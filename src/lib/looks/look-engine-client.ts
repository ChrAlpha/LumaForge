import type { LookEngine } from './look-engine'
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
 * The ingest rules on a worker, so hashing, parsing, baking and rebuilding
 * never block the page. A worker that fails rejects what it holds and is
 * replaced on the next request; disposing ends it.
 */
export function createWorkerLookEngine(
  workerFactory: () => LookEngineWorkerLike = defaultWorkerFactory,
): LookEngine {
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

  async function send(message: LookEngineCall): Promise<LookEngineResponse> {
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

  const mismatch = () =>
    new Error('The look worker answered another kind of request.')

  return {
    async ingest(request) {
      const response = await send({ op: 'ingest', request })
      if (!response.ok || response.op !== 'ingest') throw mismatch()
      return response.result
    },
    async rebuild(record, source) {
      const response = await send({ op: 'rebuild', record, source })
      if (!response.ok || response.op !== 'rebuild') throw mismatch()
      return response.result
    },
    async contractFile(contract) {
      const response = await send({ op: 'contract-file', contract })
      if (!response.ok || response.op !== 'contract-file') throw mismatch()
      return response.file
    },
    dispose() {
      if (worker) fail(worker, 'The look library closed.')
    },
  }
}
