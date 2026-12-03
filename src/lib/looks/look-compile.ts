import type {
  AnyCompileTarget,
  CompileTargetId,
  FidelityReproduction,
  LookFidelityReport,
  RegisteredCompileTarget,
  TargetDelivery,
} from '@lumaforge/look-compiler'
import {
  ArtifactRecognitionError,
  artifactTarget,
  compileLook,
  compileTargetById,
  LumixCardBaseError,
  parseLookFidelityReport,
  prepareArtifactVerification,
} from '@lumaforge/look-compiler'
import type { LookRecord } from '@lumaforge/render-engine/manifest'

import type { StoredSourceBytes } from './look-engine'
import { createLookEngine } from './look-engine'
import type { TakenArtifact } from './look-library'

/** A kept look to compile, as the library stores it, and what to compile it for. */
export interface LookCompileRequest {
  readonly record: LookRecord
  readonly source: StoredSourceBytes
  readonly targetId: CompileTargetId
  /** Named option values the target declares; its defaults fill the rest. */
  readonly options: Readonly<Record<string, string | number>>
  /** The look strength baked into the artifact. */
  readonly intensity: number
}

/** A compiled artifact, with the name its target delivers it under. */
export interface CompiledArtifact {
  readonly bytes: Uint8Array
  readonly sha256: string
  readonly filename: string
  /**
   * Where the target delivers it: a LUMIX card's root, where the library
   * claims the name for the artifact, or Camera Raw's profiles folder.
   */
  readonly delivery: TargetDelivery['kind']
  /** The stored look's title, which names the file. */
  readonly title: string
}

export type LookCompileAnswer =
  /** An artifact and its report; an approximate one is the user's to accept. */
  | {
      readonly kind: 'compiled'
      readonly report: LookFidelityReport
      readonly artifact: CompiledArtifact
    }
  /**
   * No artifact: the look does not rebuild from its stored source, the
   * target cannot take it, or the artifact exceeds the fidelity
   * thresholds. A report says what was measured, when anything was.
   */
  | {
      readonly kind: 'refused'
      readonly reason:
        'rebuild' | 'invalid-look' | 'unsupported-input' | 'fidelity'
      readonly message: string
      readonly report: LookFidelityReport | null
    }

/**
 * Compile a stored look for a target, as `lmfg look compile` does: the look
 * is rebuilt from its source under its recorded contract, which must
 * reproduce its recorded `look_sha256`, then fitted, encoded, decoded and
 * measured against its reference render. The artifact and its delivered
 * name carry the record's title, as `lmfg`'s do. An approximate artifact is
 * returned with its verdict; accepting it is the user's call.
 */
export async function compileStoredLook(
  request: LookCompileRequest,
  signal?: AbortSignal,
): Promise<LookCompileAnswer> {
  const target: AnyCompileTarget | undefined = compileTargetById(
    request.targetId,
  )
  if (!target) throw new Error(`Unknown compile target ${request.targetId}.`)
  const rebuilt = await createLookEngine().rebuild(
    request.record,
    request.source,
  )
  if (rebuilt.kind === 'refused')
    return {
      kind: 'refused',
      reason: 'rebuild',
      message: rebuilt.refusal.message,
      report: null,
    }
  signal?.throwIfAborted()
  const compiled = await compileLook(
    rebuilt.look,
    target,
    {
      title: request.record.title,
      intensity: request.intensity,
      acceptApproximate: true,
      targetOptions: request.options,
    },
    signal,
  )
  if (!compiled.artifact || !compiled.report) {
    const refusal = compiled.refusal
    return {
      kind: 'refused',
      reason: refusal && 'accepted' in refusal ? refusal.reason : 'fidelity',
      message: refusal?.message ?? 'The target refused this look.',
      report: compiled.report,
    }
  }
  const { delivery } = target
  const filename =
    delivery.kind === 'card-root'
      ? delivery.cardFilename(request.record.title, compiled.artifact.sha256)
      : delivery.filename(request.record.title, request.record.look_sha256)
  return {
    kind: 'compiled',
    report: compiled.report,
    artifact: {
      bytes: compiled.artifact.bytes,
      sha256: compiled.artifact.sha256,
      filename,
      delivery: delivery.kind,
      title: request.record.title,
    },
  }
}

/** A file to verify against a kept look, with the artifacts taken from that look. */
export interface LookVerifyRequest {
  readonly record: LookRecord
  readonly source: StoredSourceBytes
  readonly bytes: Uint8Array
  readonly taken: readonly TakenArtifact[]
}

/** The file measured against the look, and the report it was taken under when there is one. */
export interface LookVerification {
  /** The report the file was taken with and the name it was taken under; null for a file never taken from this look. */
  readonly recorded: {
    readonly report: LookFidelityReport
    readonly filename: string
  } | null
  readonly report: LookFidelityReport
  /** The recorded report against this measurement, by the reproduction rule. */
  readonly comparison: FidelityReproduction | null
}

export type LookVerifyAnswer =
  | {
      readonly kind: 'verified'
      readonly targetId: RegisteredCompileTarget['id']
      readonly verifications: readonly LookVerification[]
    }
  /**
   * Nothing was measured: no target recognizes the bytes, a cube is not a
   * LUMIX card file, the target cannot read them, the look does not rebuild
   * from its stored source, or the target does not take the look.
   */
  | {
      readonly kind: 'refused'
      readonly reason:
        | 'rebuild'
        | 'unrecognized'
        /** A cube that reads, but not as a LUMIX card file: no unadjusted V-Log photo style over the unit domain. */
        | 'not-card'
        /** The recognized target cannot decode the bytes: a damaged file. */
        | 'unreadable'
        | 'unsupported-input'
      readonly targetId: RegisteredCompileTarget['id'] | null
      /** The compiler's own words, for diagnosis; the page says why in its own copy. */
      readonly message: string
    }

/**
 * Verify a file against a stored look, as `lmfg look verify <file> --look`
 * does: the target is the one the bytes are, the look is rebuilt from its
 * source under its recorded contract, and the file is measured against
 * each report it was taken under from this look, compared by the
 * reproduction rule. A file never taken from this look is measured afresh
 * at full strength.
 */
export async function verifyAgainstStoredLook(
  request: LookVerifyRequest,
): Promise<LookVerifyAnswer> {
  // The file first, as the CLI reads it: a wrong pick is refused before
  // the look is rebuilt.
  let artifact: Awaited<ReturnType<typeof prepareArtifactVerification>>
  try {
    artifact = await prepareArtifactVerification(request.bytes)
  } catch (error) {
    const recognized =
      error instanceof ArtifactRecognitionError
        ? null
        : (artifactTarget(request.bytes)?.id ?? null)
    return {
      kind: 'refused',
      reason: !recognized
        ? 'unrecognized'
        : error instanceof LumixCardBaseError
          ? 'not-card'
          : 'unreadable',
      targetId: recognized,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  const { target, sha256 } = artifact
  const rebuilt = await createLookEngine().rebuild(
    request.record,
    request.source,
  )
  if (rebuilt.kind === 'refused')
    return {
      kind: 'refused',
      reason: 'rebuild',
      targetId: target.id,
      message: rebuilt.refusal.message,
    }
  const acceptance = target.accepts(rebuilt.look)
  if (!acceptance.accepted)
    return {
      kind: 'refused',
      reason: 'unsupported-input',
      targetId: target.id,
      message: acceptance.message,
    }
  const taken = request.taken.filter(
    (entry) =>
      entry.artifact_sha256 === sha256 && entry.target_id === target.id,
  )
  const verifications: LookVerification[] = []
  for (const entry of taken) {
    const parsed = parseLookFidelityReport(entry.report)
    if (!parsed.ok) throw new Error(parsed.message)
    const measured = artifact.verify(rebuilt.look, parsed.report)
    verifications.push({
      recorded: { report: parsed.report, filename: entry.filename },
      ...measured,
    })
  }
  if (!verifications.length)
    verifications.push({ recorded: null, ...artifact.verify(rebuilt.look) })
  return { kind: 'verified', targetId: target.id, verifications }
}
