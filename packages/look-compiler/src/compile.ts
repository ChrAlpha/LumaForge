import type { Look } from '@lumaforge/luma-color-runtime'
import { LOOK_INTENSITY_BOUNDS } from '@lumaforge/luma-color-runtime'
import { IdentifiedLook, sha256Hex } from '@lumaforge/render-engine/manifest'

import type { TargetModelRef } from './fidelity-layer'
import { measureLookFidelity } from './report'
import type { CompileTargetId, LookFidelityReport } from './report-schema'
import type { LookTestSet } from './test-set'
import { copyLookTestSet } from './test-set'
import { VERDICTS } from './verdict'

export interface ArtifactNaming {
  readonly title: string
  /** Card basenames already used, mapped to the artifact digest when known. */
  readonly occupied?: ReadonlyMap<string, string | null>
}

export interface EncodedArtifact {
  readonly bytes: Uint8Array
  readonly sha256: string
  readonly filename: string
  readonly mediaType: string
}

export type TargetAcceptance =
  | { readonly accepted: true }
  | {
      readonly accepted: false
      readonly reason: 'invalid-look' | 'unsupported-input'
      readonly message: string
    }

export interface CompileTarget<Params, Interpolation extends string> {
  readonly id: CompileTargetId
  readonly version: number
  readonly model: TargetModelRef
  readonly interpolations: readonly [Interpolation, ...Interpolation[]]
  accepts: (look: Look) => TargetAcceptance
  fit: (
    look: Look,
    intensity: number,
    signal?: AbortSignal,
  ) => Params | Promise<Params>
  encode: (params: Params, naming: ArtifactNaming) => EncodedArtifact
  decode: (bytes: Uint8Array) => Params
  describe: (
    params: Params,
    look: Look,
    intensity: number,
  ) => {
    options: LookFidelityReport['target']['options']
    labels: readonly string[]
  }
  renderPipeline: (
    params: Params,
    set: LookTestSet,
    interpolation: Interpolation,
  ) => Float64Array
  renderEncoding: (
    params: Params,
    look: Look,
    set: LookTestSet,
    interpolation: Interpolation,
  ) => Float64Array | null
}

function higherLoss(a: LookFidelityReport, b: LookFidelityReport): boolean {
  if (a.verdict !== b.verdict)
    return VERDICTS.indexOf(a.verdict) > VERDICTS.indexOf(b.verdict)
  const p95 = (report: LookFidelityReport) =>
    Math.max(
      report.encoding?.overall.p95 ?? 0,
      report.pipeline?.overall.p95 ?? 0,
    )
  return p95(a) > p95(b)
}

/** Compilation and verification decode the bytes and measure exactly the same model passes. */
export function measureArtifact<Params, Mode extends string>(
  look: Look,
  target: CompileTarget<Params, Mode>,
  bytes: Uint8Array,
  filename: string,
  intensity: number,
): LookFidelityReport {
  const artifact = {
    sha256: sha256Hex(bytes),
    byte_size: bytes.byteLength,
    filename,
  }
  const params = target.decode(bytes)
  const description = target.describe(params, look, intensity)
  const options = description.options
  const labels =
    target.model.validation === 'spec'
      ? description.labels
      : [...description.labels, 'non-spec-pipeline']
  const samples = copyLookTestSet()
  const reports = target.interpolations.map((mode) =>
    measureLookFidelity({
      look,
      intensity,
      artifact,
      target: { id: target.id, version: target.version, options },
      encoding: target.renderEncoding(params, look, samples, mode),
      pipeline: {
        encodedSrgb: target.renderPipeline(params, samples, mode),
        model: target.model,
      },
      labels:
        target.interpolations.length > 1
          ? [...labels, 'interpolation-assumed', mode]
          : labels,
    }),
  )
  return reports.reduce((worst, next) =>
    higherLoss(next, worst) ? next : worst,
  )
}

export interface CompileResult {
  readonly report: LookFidelityReport | null
  readonly artifact: EncodedArtifact | null
  readonly refusal?:
    | Exclude<TargetAcceptance, { accepted: true }>
    | {
        readonly reason: 'fidelity' | 'approximate-not-accepted'
        readonly message: string
      }
}

export async function compileLook<Params, Mode extends string>(
  look: Look,
  target: CompileTarget<Params, Mode>,
  options: ArtifactNaming & {
    readonly intensity?: number
    readonly acceptApproximate?: boolean
  },
  signal?: AbortSignal,
): Promise<CompileResult> {
  const intensity = options.intensity ?? 1
  if (
    !Number.isFinite(intensity) ||
    intensity < LOOK_INTENSITY_BOUNDS.min ||
    intensity > LOOK_INTENSITY_BOUNDS.max
  )
    throw new RangeError('Look intensity is outside its bounds.')
  signal?.throwIfAborted()
  const acceptance = target.accepts(look)
  if (!acceptance.accepted) {
    const report =
      acceptance.reason === 'invalid-look'
        ? null
        : measureLookFidelity({
            look,
            intensity,
            artifact: null,
            target: { id: target.id, version: target.version, options: {} },
            pipeline: null,
            encoding: null,
            labels: [acceptance.reason],
          })
    return { report, artifact: null, refusal: acceptance }
  }
  const snapshot = new IdentifiedLook(look)
  const params = await target.fit(snapshot, intensity, signal)
  signal?.throwIfAborted()
  const encoded = target.encode(params, options)
  const report = measureArtifact(
    snapshot,
    target,
    encoded.bytes,
    encoded.filename,
    intensity,
  )
  if (report.verdict === 'refused')
    return {
      report,
      artifact: null,
      refusal: {
        reason: 'fidelity',
        message: 'The artifact exceeds the fidelity thresholds.',
      },
    }
  if (report.verdict === 'approximate' && !options.acceptApproximate)
    return {
      report,
      artifact: null,
      refusal: {
        reason: 'approximate-not-accepted',
        message:
          'Writing an approximate artifact requires --accept-approximate.',
      },
    }
  return { report, artifact: encoded }
}
