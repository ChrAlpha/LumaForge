import type { Look } from '@lumaforge/luma-color-runtime'
import { LOOK_INTENSITY_BOUNDS } from '@lumaforge/luma-color-runtime'
import { IdentifiedLook, sha256Hex } from '@lumaforge/render-engine/manifest'

import type { ExactEligibility, TargetModelRef } from './fidelity-layer'
import { measureLookFidelity } from './report'
import type { CompileTargetId, LookFidelityReport } from './report-schema'
import type { LookTestSet } from './test-set'
import { copyLookTestSet } from './test-set'
import { VERDICTS } from './verdict'

export interface EncodedArtifact {
  readonly bytes: Uint8Array
  readonly sha256: string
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
  readonly mediaType: string
  readonly model: TargetModelRef
  readonly interpolations: readonly [Interpolation, ...Interpolation[]]
  accepts: (look: Look) => TargetAcceptance
  fit: (
    look: Look,
    intensity: number,
    signal?: AbortSignal,
  ) => Params | Promise<Params>
  encode: (params: Params, title: string) => Uint8Array
  decode: (bytes: Uint8Array) => Params
  describe: (
    params: Params,
    look: Look,
    compiledIntensity?: number,
  ) => {
    options: LookFidelityReport['target']['options']
    eligibility: ExactEligibility
  }
  renderPipeline: (
    params: Params,
    set: LookTestSet,
    interpolation: Interpolation,
  ) => Float64Array
  renderEncoding: (
    params: Params,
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

export function decodeArtifact<Params>(
  bytes: Uint8Array,
  decode: (bytes: Uint8Array) => Params,
) {
  return {
    params: decode(bytes),
    identity: { sha256: sha256Hex(bytes), byte_size: bytes.byteLength },
  }
}

/** Every model pass measures the same decoded bytes and artifact identity. */
export function measureArtifact<Params, Mode extends string>(
  look: Look,
  target: CompileTarget<Params, Mode>,
  decoded: {
    params: Params
    identity: NonNullable<LookFidelityReport['artifact']>
  },
  { intensity, knownFit }: { intensity: number; knownFit: boolean },
): LookFidelityReport {
  const { params, identity: artifact } = decoded
  const { options, eligibility } = target.describe(
    params,
    look,
    knownFit ? intensity : undefined,
  )
  const samples = copyLookTestSet()
  const reports = target.interpolations.map((mode) =>
    measureLookFidelity({
      look,
      intensity,
      artifact,
      target: { id: target.id, version: target.version, options },
      exact_eligibility: eligibility,
      encoding: target.renderEncoding(params, samples, mode),
      pipeline: {
        encodedSrgb: target.renderPipeline(params, samples, mode),
        model: target.model,
      },
      labels:
        target.interpolations.length > 1 ? ['interpolation-assumed', mode] : [],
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
  options: {
    readonly title: string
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
            exact_eligibility: null,
            pipeline: null,
            encoding: null,
            labels: [acceptance.reason],
          })
    return { report, artifact: null, refusal: acceptance }
  }
  const snapshot = new IdentifiedLook(look)
  const params = await target.fit(snapshot, intensity, signal)
  signal?.throwIfAborted()
  const bytes = target.encode(params, options.title)
  const decoded = decodeArtifact(bytes, target.decode)
  const report = measureArtifact(snapshot, target, decoded, {
    intensity,
    knownFit: true,
  })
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
  return {
    report,
    artifact: {
      bytes,
      sha256: decoded.identity.sha256,
      mediaType: target.mediaType,
    },
  }
}
