import type { Look, LUTRole } from '@lumaforge/luma-color-runtime'
import { LOOK_INTENSITY_BOUNDS } from '@lumaforge/luma-color-runtime'
import { IdentifiedLook, sha256Hex } from '@lumaforge/render-engine/manifest'

import type { ExactEligibility, TargetModelRef } from './fidelity-layer'
import type { LookReference } from './reference'
import { renderLookReference } from './reference'
import { measureAgainstReference, measureLookFidelity } from './report'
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

/** A target option takes one of the declared values; the first is its default. */
export interface TargetOptionDeclaration {
  readonly values: readonly [number, ...number[]]
  readonly description: string
}

export type TargetOptions = Readonly<Record<string, number>>

/** Where a compiled artifact goes, what holds it there, and how it is named. */
export type TargetDelivery =
  | {
      readonly kind: 'card-root'
      readonly constraints: readonly string[]
      /** A card name for the title, avoiding names `occupied` by other digests. */
      readonly cardFilename: (
        title: string,
        digest: string,
        occupied?: ReadonlyMap<string, string | null>,
      ) => string
    }
  | {
      readonly kind: 'camera-raw-profiles'
      readonly constraints: readonly string[]
      readonly filename: (title: string, lookSha256: string) => string
    }

/** A model and the look roles it measures. */
export interface TargetModelDeclaration {
  readonly model: TargetModelRef
  readonly roles: readonly LUTRole[]
  readonly inputClasses: readonly string[]
}

export interface CompileTarget<Params, Interpolation extends string> {
  readonly id: CompileTargetId
  readonly version: number
  readonly mediaType: string
  /** The extension of the workspace copy, after the artifact digest. */
  readonly extension: string
  readonly delivery: TargetDelivery
  /** Whether a delivered artifact may carry this file name. */
  readonly isDeliveredFilename: (name: string) => boolean
  readonly options: Readonly<Record<string, TargetOptionDeclaration>>
  /** Every model the target measures with; each look role has exactly one. */
  readonly models: readonly TargetModelDeclaration[]
  /** The cube formats its decoder takes as a hint, if any. */
  readonly formats: readonly string[]
  readonly interpolations: readonly [Interpolation, ...Interpolation[]]
  /** Whether these bytes are this target's artifact format. */
  recognizes: (bytes: Uint8Array) => boolean
  accepts: (look: Look) => TargetAcceptance
  fit: (
    look: Look,
    intensity: number,
    options: TargetOptions,
    signal?: AbortSignal,
  ) => Params | Promise<Params>
  encode: (params: Params, title: string) => Uint8Array
  decode: (bytes: Uint8Array, format?: string) => Params | Promise<Params>
  describe: (
    params: Params,
    look: Look,
    compiledIntensity?: number,
  ) => {
    options: LookFidelityReport['target']['options']
    eligibility: ExactEligibility
  }
  /** Facts about this artifact for this look that the report names. */
  labels: (params: Params, look: Look) => readonly string[]
  renderPipeline: (
    params: Params,
    set: LookTestSet,
    interpolation: Interpolation,
  ) => Float64Array
  renderEncoding: (
    params: Params,
    set: LookTestSet,
    interpolation: Interpolation,
    look: Look,
  ) => Float64Array | null
}

export class TargetOptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TargetOptionError'
  }
}

/** The model a target measures this look with, chosen by the look's role. */
export function modelForLook(
  target: Pick<CompileTarget<unknown, string>, 'id' | 'models'>,
  look: Look,
): TargetModelRef {
  const declared = target.models.find(({ roles }) =>
    roles.includes(look.contract.role),
  )
  if (!declared)
    throw new Error(
      `The ${target.id} target has no model for the ${look.contract.role} role.`,
    )
  return declared.model
}

/** Resolve named option values against the target's declaration, with defaults. */
export function resolveTargetOptions(
  target: Pick<CompileTarget<unknown, string>, 'id' | 'options'>,
  requested: Readonly<Record<string, string | number>> = {},
): TargetOptions {
  const resolved: Record<string, number> = {}
  for (const name of Object.keys(requested)) {
    if (!Object.hasOwn(target.options, name))
      throw new TargetOptionError(
        `The ${target.id} target has no option "${name}".`,
      )
  }
  for (const [name, declaration] of Object.entries(target.options)) {
    const raw = Object.hasOwn(requested, name) ? requested[name] : undefined
    const value =
      raw === undefined
        ? declaration.values[0]
        : typeof raw === 'number' || /^\d+$/.test(raw)
          ? Number(raw)
          : Number.NaN
    if (!declaration.values.includes(value))
      throw new TargetOptionError(
        `The ${target.id} option ${name} takes ${declaration.values.join(' or ')}.`,
      )
    resolved[name] = value
  }
  return Object.freeze(resolved)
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

export async function decodeArtifact<Params>(
  bytes: Uint8Array,
  decode: (bytes: Uint8Array) => Params | Promise<Params>,
) {
  return {
    params: await decode(bytes),
    identity: { sha256: sha256Hex(bytes), byte_size: bytes.byteLength },
  }
}

/** Every model pass measures the same decoded bytes and artifact identity against one reference. */
export function measureArtifact<Params, Mode extends string>(
  look: Look,
  target: CompileTarget<Params, Mode>,
  decoded: {
    params: Params
    identity: NonNullable<LookFidelityReport['artifact']>
  },
  reference: LookReference,
  { knownFit }: { knownFit: boolean },
): LookFidelityReport {
  const { params, identity: artifact } = decoded
  const { options, eligibility } = target.describe(
    params,
    look,
    knownFit ? reference.reference.intensity : undefined,
  )
  const samples = copyLookTestSet()
  const model = modelForLook(target, look)
  const artifactLabels = target.labels(params, look)
  const reports = target.interpolations.map((mode) =>
    measureAgainstReference(reference, {
      artifact,
      target: { id: target.id, version: target.version, options },
      exact_eligibility: eligibility,
      encoding: target.renderEncoding(params, samples, mode, look),
      pipeline: {
        encodedSrgb: target.renderPipeline(params, samples, mode),
        model,
      },
      labels: [
        ...(target.interpolations.length > 1
          ? ['interpolation-assumed', mode]
          : []),
        ...artifactLabels,
      ],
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
    /** Named option values, resolved against the target's declaration. */
    readonly targetOptions?: Readonly<Record<string, string | number>>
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
  const params = await target.fit(
    snapshot,
    intensity,
    resolveTargetOptions(target, options.targetOptions),
    signal,
  )
  signal?.throwIfAborted()
  const bytes = target.encode(params, options.title)
  const decoded = await decodeArtifact(bytes, target.decode)
  const report = measureArtifact(
    snapshot,
    target,
    decoded,
    renderLookReference(snapshot, intensity),
    { knownFit: true },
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
  return {
    report,
    artifact: {
      bytes,
      sha256: decoded.identity.sha256,
      mediaType: target.mediaType,
    },
  }
}
