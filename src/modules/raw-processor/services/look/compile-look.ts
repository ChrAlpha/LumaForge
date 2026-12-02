import type {
  CompileTargetId,
  LookFidelityReport,
} from '@lumaforge/look-compiler'

import type { LookAccess } from '~/lib/looks/look-access'
import type {
  CompiledArtifact,
  LookCompileAnswer,
  LookCompileRequest,
} from '~/lib/looks/look-compile'

/**
 * What a compile is for: a kept look, the strength it bakes, a target and
 * its options. A result answers only the order it was made for, so a look,
 * strength or choice changed since never takes a stale file.
 */
export interface CompileOrder {
  readonly lookSha256: string
  /** The title the artifact and its delivered name carry. */
  readonly title: string
  readonly intensity: number
  readonly targetId: CompileTargetId
  readonly options: Readonly<Record<string, string | number>>
}

export type CompileOutcome =
  | (LookCompileAnswer & { readonly order: CompileOrder })
  /** Nothing was compiled: the library is not open, or no longer holds the look as stored. */
  | {
      readonly kind: 'unavailable'
      readonly reason: 'library' | 'missing'
      readonly order: CompileOrder
    }

export type CompiledOutcome = Extract<CompileOutcome, { kind: 'compiled' }>

export interface CompileContext {
  readonly looks: LookAccess
  /** The compiler on a worker of its own (`compileLookInWorker`). */
  readonly compile: (
    request: LookCompileRequest,
    signal?: AbortSignal,
  ) => Promise<LookCompileAnswer>
}

/** Whether two orders ask for the same compile. */
export function sameCompileOrder(a: CompileOrder, b: CompileOrder): boolean {
  const optionKeys = Object.keys(a.options)
  return (
    a.lookSha256 === b.lookSha256 &&
    a.title === b.title &&
    a.intensity === b.intensity &&
    a.targetId === b.targetId &&
    optionKeys.length === Object.keys(b.options).length &&
    optionKeys.every((key) => a.options[key] === b.options[key])
  )
}

/**
 * Compile a look the library keeps, as `lmfg look compile` does, and keep
 * the report it makes, refused ones included. The look is rebuilt on the
 * compile's worker from the record and bytes the library stores.
 */
export async function compileKeptLook(
  order: CompileOrder,
  ctx: CompileContext,
  signal?: AbortSignal,
): Promise<CompileOutcome> {
  const library = await ctx.looks.library()
  if (!library) return { kind: 'unavailable', reason: 'library', order }
  const stored = await library.readLook(order.lookSha256)
  if (!stored) return { kind: 'unavailable', reason: 'missing', order }
  signal?.throwIfAborted()
  const answer = await ctx.compile(
    {
      record: stored.record,
      source: stored.source,
      targetId: order.targetId,
      options: order.options,
      intensity: order.intensity,
      title: order.title,
    },
    signal,
  )
  if (answer.report) await keepReport(library, answer.report)
  return { ...answer, order }
}

async function keepReport(
  library: { storeReport: (report: LookFidelityReport) => Promise<void> },
  report: LookFidelityReport,
) {
  try {
    await library.storeReport(report)
  } catch {
    // A full store keeps no report; the result on screen still stands, and
    // the artifact the user takes is recorded when there is room.
  }
}

/**
 * Take a compiled artifact: hand it to `deliver`, and record it in the
 * library under the report it was compiled with, as `lmfg` records an
 * accepted compilation. The file is the user's even when the library
 * cannot record it.
 */
export async function takeCompiledArtifact(
  outcome: CompiledOutcome,
  ctx: Pick<CompileContext, 'looks'>,
  deliver: (artifact: CompiledArtifact) => void,
): Promise<void> {
  deliver(outcome.artifact)
  const library = await ctx.looks.library()
  if (!library) return
  try {
    await library.recordCompilation({
      artifact_sha256: outcome.artifact.sha256,
      report_sha256: outcome.report.report_sha256,
      look_sha256: outcome.order.lookSha256,
      target_id: outcome.order.targetId,
      filename: outcome.artifact.filename,
    })
  } catch {
    // The download stands; without room the library forgets this one.
  }
}
