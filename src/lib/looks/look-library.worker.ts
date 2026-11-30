import type { LookSourceBytes } from '@lumaforge/look-compiler'
import type { LookRecord } from '@lumaforge/render-engine/manifest'

import type { IngestRequest, IngestResult, RebuildResult } from './look-engine'
import { createLookEngine } from './look-engine'

/** One call the library makes on the worker. */
export type LookEngineCall =
  | { readonly op: 'ingest'; readonly request: IngestRequest }
  | {
      readonly op: 'rebuild'
      readonly record: LookRecord
      readonly source: LookSourceBytes
    }

export type LookEngineRequest = LookEngineCall & { readonly id: number }

export type LookEngineResponse =
  | {
      readonly id: number
      readonly ok: true
      readonly result: IngestResult | RebuildResult
    }
  | { readonly id: number; readonly ok: false; readonly message: string }

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<LookEngineRequest>) => void) | null
  postMessage: (message: LookEngineResponse) => void
}

const engine = createLookEngine()

/** A refusal crosses the thread boundary without the reader's error object. */
function withoutCause<T extends IngestResult | RebuildResult>(result: T): T {
  if (result.kind !== 'refused' || result.refusal.cause === undefined)
    return result
  const { cause: _cause, ...refusal } = result.refusal
  return { ...result, refusal }
}

scope.onmessage = (event) => {
  const message = event.data
  const run =
    message.op === 'ingest'
      ? engine.ingest(message.request)
      : engine.rebuild(message.record, message.source)
  // Tables are cloned, never transferred: the library may hand the same
  // look to the preview and to an export snapshot.
  run.then(
    (result) =>
      scope.postMessage({
        id: message.id,
        ok: true,
        result: withoutCause(result),
      }),
    (error: unknown) =>
      scope.postMessage({
        id: message.id,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }),
  )
}
