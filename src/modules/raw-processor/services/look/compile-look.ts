import type {
  CompileTargetId,
  LookFidelityReport,
} from '@lumaforge/look-compiler'
import { assignCardFilename } from '@lumaforge/look-compiler/card-names'

import type { CardWrite } from '~/lib/looks/card-delivery'
import {
  CardReadBackError,
  pickCardRoot,
  writeCardFile,
} from '~/lib/looks/card-delivery'
import type { LookAccess } from '~/lib/looks/look-access'
import type {
  CompiledArtifact,
  LookCompileAnswer,
  LookCompileRequest,
} from '~/lib/looks/look-compile'
import type { LookLibrary } from '~/lib/looks/look-library'

/**
 * What a compile is for: a kept look, the strength it bakes, a target and
 * its options. A result answers only the order it was made for, so a look,
 * strength or choice changed since never takes a stale file. The file
 * carries the stored look's title.
 */
export interface CompileOrder {
  readonly lookSha256: string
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
    },
    signal,
  )
  if (answer.report) await keepReport(library, answer.report)
  if (answer.kind !== 'compiled' || answer.artifact.delivery !== 'card-root')
    return { ...answer, order }
  return {
    ...answer,
    artifact: {
      ...answer.artifact,
      filename: await claimCardName(library, answer.artifact, signal),
    },
    order,
  }
}

/**
 * Claim the card name a LUMIX file is offered under, as `lmfg` claims one
 * when it compiles: the title's stem, or the stem with a digest suffix when
 * another artifact holds it. Claimed before it is offered, the file saves
 * under the name its button shows, at once on the click. A compile
 * cancelled before its offer claims no further name; a library that cannot
 * write the claim leaves the rule's own name.
 */
async function claimCardName(
  library: Pick<LookLibrary, 'claimCardName'>,
  artifact: CompiledArtifact,
  signal: AbortSignal | undefined,
) {
  try {
    return await assignCardFilename(
      artifact.title,
      artifact.sha256,
      async (filename) => {
        signal?.throwIfAborted()
        return (await library.claimCardName(filename, artifact.sha256))
          ? filename
          : null
      },
    )
  } catch {
    signal?.throwIfAborted()
    return artifact.filename
  }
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
  if (library) await recordTaken(library, outcome, outcome.artifact.filename)
}

async function recordTaken(
  library: Pick<LookLibrary, 'recordCompilation'>,
  outcome: CompiledOutcome,
  filename: string,
) {
  try {
    await library.recordCompilation({
      artifact_sha256: outcome.artifact.sha256,
      report_sha256: outcome.report.report_sha256,
      look_sha256: outcome.order.lookSha256,
      target_id: outcome.order.targetId,
      filename,
    })
  } catch {
    // The file stands; without room the library forgets this one.
  }
}

export type CardWriteOutcome =
  | ({ readonly kind: 'written' } & CardWrite)
  /** Nothing was asked of the card: the picker was dismissed. */
  | { readonly kind: 'cancelled' }
  | {
      readonly kind: 'refused'
      /** The library is not open to claim the name, or the browser did not let the page write to the folder. */
      readonly reason: 'library' | 'folder'
    }
  /** The card gave back other bytes than it was given for `filename`. */
  | {
      readonly kind: 'refused'
      readonly reason: 'read-back'
      readonly filename: string
    }
  | { readonly kind: 'failed'; readonly message: string }

function domErrorName(error: unknown) {
  return error instanceof DOMException ? error.name : null
}

/**
 * Write a compiled LUMIX file to the root of a card the user picks, under
 * a card name the library claims for it, and record it as taken under that
 * name. The picker opens first, inside the click that asked for it.
 */
export async function writeCompiledToCard(
  outcome: CompiledOutcome,
  ctx: Pick<CompileContext, 'looks'>,
  pick: () => Promise<FileSystemDirectoryHandle> = pickCardRoot,
): Promise<CardWriteOutcome> {
  let root: FileSystemDirectoryHandle
  try {
    root = await pick()
  } catch (error) {
    const name = domErrorName(error)
    if (name === 'AbortError') return { kind: 'cancelled' }
    if (name === 'NotAllowedError' || name === 'SecurityError')
      return { kind: 'refused', reason: 'folder' }
    return { kind: 'failed', message: String(error) }
  }
  const library = await ctx.looks.library()
  if (!library) return { kind: 'refused', reason: 'library' }
  const { artifact } = outcome
  let written: CardWrite
  try {
    written = await writeCardFile(root, artifact.title, artifact, (filename) =>
      library.claimCardName(filename, artifact.sha256),
    )
  } catch (error) {
    if (error instanceof CardReadBackError)
      return { kind: 'refused', reason: 'read-back', filename: error.filename }
    if (domErrorName(error) === 'NotAllowedError')
      return { kind: 'refused', reason: 'folder' }
    return {
      kind: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  await recordTaken(library, outcome, written.filename)
  return { kind: 'written', ...written }
}
