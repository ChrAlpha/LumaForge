import type {
  AnyCompileTarget,
  CompileTargetId,
  LookFidelityReport,
} from '@lumaforge/look-compiler'
import { compileLook, compileTargetById } from '@lumaforge/look-compiler'
import type { LookRecord } from '@lumaforge/render-engine/manifest'

import type { StoredSourceBytes } from './look-engine'
import { createLookEngine } from './look-engine'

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
    },
  }
}
