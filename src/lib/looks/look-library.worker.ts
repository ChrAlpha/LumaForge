import type { ContractFile } from '@lumaforge/look-compiler'
import type { LookContract } from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'

import type {
  IngestRequest,
  IngestResult,
  RebuildResult,
  StoredSourceBytes,
} from './look-engine'
import { createLookEngine } from './look-engine'

/** One call the library makes on the worker. */
export type LookEngineCall =
  | { readonly op: 'ingest'; readonly request: IngestRequest }
  | {
      readonly op: 'rebuild'
      readonly record: LookRecord
      readonly source: StoredSourceBytes
    }
  | { readonly op: 'contract-file'; readonly contract: LookContract }

export type LookEngineRequest = LookEngineCall & { readonly id: number }

export type LookEngineResponse =
  | {
      readonly id: number
      readonly ok: true
      readonly op: 'ingest'
      readonly result: IngestResult
    }
  | {
      readonly id: number
      readonly ok: true
      readonly op: 'rebuild'
      readonly result: RebuildResult
    }
  | {
      readonly id: number
      readonly ok: true
      readonly op: 'contract-file'
      readonly file: ContractFile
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

const fail = (id: number, error: unknown) =>
  scope.postMessage({
    id,
    ok: false,
    message: error instanceof Error ? error.message : String(error),
  })

scope.onmessage = (event) => {
  const message = event.data
  // Tables are cloned, never transferred: the library may hand the same
  // look to the preview and to an export snapshot.
  if (message.op === 'ingest')
    engine.ingest(message.request).then(
      (result) =>
        scope.postMessage({
          id: message.id,
          ok: true,
          op: 'ingest',
          result: withoutCause(result),
        }),
      (error: unknown) => fail(message.id, error),
    )
  else if (message.op === 'contract-file')
    engine.contractFile(message.contract).then(
      (file) =>
        scope.postMessage({
          id: message.id,
          ok: true,
          op: 'contract-file',
          file,
        }),
      (error: unknown) => fail(message.id, error),
    )
  else
    engine.rebuild(message.record, message.source).then(
      (result) =>
        scope.postMessage({
          id: message.id,
          ok: true,
          op: 'rebuild',
          result: withoutCause(result),
        }),
      (error: unknown) => fail(message.id, error),
    )
}
