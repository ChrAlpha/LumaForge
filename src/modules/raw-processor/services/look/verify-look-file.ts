import type { LookAccess } from '~/lib/looks/look-access'
import type {
  LookVerifyAnswer,
  LookVerifyRequest,
} from '~/lib/looks/look-compile'

/** A file to verify against a kept look: the look a verification answers, and the file. */
export interface VerifyOrder {
  readonly lookSha256: string
  readonly file: File
}

export type VerifyOutcome =
  | (LookVerifyAnswer & { readonly order: VerifyOrder })
  /** Nothing was measured: the library is not open, or no longer holds the look as stored. */
  | {
      readonly kind: 'unavailable'
      readonly reason: 'library' | 'missing'
      readonly order: VerifyOrder
    }

export interface VerifyContext {
  readonly looks: LookAccess
  /** The verifier on a worker of its own (`verifyFileInWorker`). */
  readonly verify: (
    request: LookVerifyRequest,
    signal?: AbortSignal,
  ) => Promise<LookVerifyAnswer>
}

/**
 * Verify a file against a look the library keeps, as `lmfg look verify
 * <file> --look` does: against each report the file was taken under from
 * this look, or afresh when it was never taken from it. The worker rebuilds
 * the look from the record and bytes the library stores. Nothing is
 * written.
 */
export async function verifyFileAgainstKeptLook(
  order: VerifyOrder,
  ctx: VerifyContext,
  signal?: AbortSignal,
): Promise<VerifyOutcome> {
  const library = await ctx.looks.library()
  if (!library) return { kind: 'unavailable', reason: 'library', order }
  const [stored, taken] = await Promise.all([
    library.readLook(order.lookSha256),
    library.takenFrom(order.lookSha256),
  ])
  if (!stored) return { kind: 'unavailable', reason: 'missing', order }
  const bytes = new Uint8Array(await order.file.arrayBuffer())
  signal?.throwIfAborted()
  const answer = await ctx.verify(
    { record: stored.record, source: stored.source, bytes, taken },
    signal,
  )
  return { ...answer, order }
}
