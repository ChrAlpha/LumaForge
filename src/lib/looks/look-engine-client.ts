import type { LookEngine } from './look-engine'
import { createLookEngine } from './look-engine'
import type {
  LookEngineCall,
  LookEngineRequest,
  LookEngineResponse,
} from './look-library.worker'

export interface LookEngineWorkerLike {
  postMessage: (message: LookEngineRequest) => void
  terminate: () => void
  addEventListener: (type: string, listener: (event: never) => void) => void
}

const defaultWorkerFactory = (): LookEngineWorkerLike =>
  new Worker(new URL('./look-library.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as LookEngineWorkerLike

type Pending = {
  resolve: (response: LookEngineResponse) => void
  reject: (error: Error) => void
}

/**
 * The ingest rules on a worker, so parsing, baking and rebuilding never
 * block the page. Without worker support they run in this thread; a worker
 * that fails rejects what it holds and is replaced on the next request.
 */
export function createWorkerLookEngine(
  workerFactory: () => LookEngineWorkerLike = defaultWorkerFactory,
): LookEngine {
  if (typeof Worker === 'undefined' && workerFactory === defaultWorkerFactory)
    return createLookEngine()
  let worker: LookEngineWorkerLike | null = null
  const pending = new Map<number, Pending>()
  let nextId = 1

  function fail(failed: LookEngineWorkerLike, message: string) {
    if (worker === failed) worker = null
    failed.terminate()
    for (const { reject } of pending.values()) reject(new Error(message))
    pending.clear()
  }

  function connect(): LookEngineWorkerLike {
    if (worker) return worker
    const created = workerFactory()
    created.addEventListener('message', ((
      event: MessageEvent<LookEngineResponse>,
    ) => {
      const entry = pending.get(event.data.id)
      if (!entry) return
      pending.delete(event.data.id)
      entry.resolve(event.data)
    }) as never)
    created.addEventListener('error', (() =>
      fail(created, 'The look worker stopped.')) as never)
    created.addEventListener('messageerror', (() =>
      fail(created, 'The look worker sent an unreadable message.')) as never)
    worker = created
    return created
  }

  async function send(
    message: LookEngineCall,
  ): Promise<LookEngineResponse & { ok: true }> {
    const target = connect()
    const id = nextId++
    const response = await new Promise<LookEngineResponse>(
      (resolve, reject) => {
        pending.set(id, { resolve, reject })
        target.postMessage({ ...message, id })
      },
    )
    if (!response.ok) throw new Error(response.message)
    return response
  }

  return {
    async ingest(request) {
      const { result } = await send({ op: 'ingest', request })
      return result
    },
    async rebuild(record, source) {
      const { result } = await send({ op: 'rebuild', record, source })
      if (result.kind === 'unconfirmed')
        throw new Error('The look worker answered a rebuild with an ingest.')
      return result
    },
  }
}
