import { Worker } from 'node:worker_threads'

import { LmfgError } from '../protocol/errors'
import type {
  WorkerJob,
  WorkerJobKind,
  WorkerReply,
  WorkerRequest,
  WorkerResults,
} from './worker-protocol'
import { deserializeError } from './worker-protocol'

/** One `lmfg-worker` thread running the jobs it is sent, one at a time. */
export type LmfgWorker = {
  run: <K extends WorkerJobKind>(
    job: Extract<WorkerJob, { kind: K }>,
    transfer?: readonly ArrayBuffer[],
  ) => Promise<WorkerResults[K]>
  terminate: () => Promise<void>
}

type Pending = {
  resolve: (result: unknown) => void
  reject: (error: unknown) => void
}

/**
 * Starts a worker thread on the built `lmfg-worker` script. A job rejects
 * with the error it threw; a crashed or exited thread rejects every job it
 * still held, and every later one, with `render.failed`.
 */
export function startLmfgWorker(script: string): LmfgWorker {
  const worker = new Worker(script)
  const pending = new Map<number, Pending>()
  let nextId = 0
  let failure: LmfgError | null = null

  const fail = (error: LmfgError) => {
    failure ??= error
    for (const job of pending.values()) job.reject(failure)
    pending.clear()
  }

  worker.on('message', (reply: WorkerReply) => {
    const job = pending.get(reply.id)
    if (!job) return
    pending.delete(reply.id)
    if (reply.ok) job.resolve(reply.result)
    else job.reject(deserializeError(reply.error))
  })
  worker.on('error', (error: unknown) => {
    fail(
      new LmfgError('render.failed', {
        message: `Worker crashed: ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
      }),
    )
  })
  worker.on('messageerror', (error: unknown) => {
    fail(
      new LmfgError('render.failed', {
        message: `Worker message could not be deserialized: ${error instanceof Error ? error.message : String(error)}`,
      }),
    )
  })
  worker.on('exit', (code) => {
    fail(
      new LmfgError('render.failed', {
        message: `Worker exited with code ${code}.`,
      }),
    )
  })

  return {
    run(job, transfer = []) {
      if (failure) return Promise.reject(failure)
      const id = nextId
      nextId += 1
      return new Promise((resolve, reject) => {
        const request: WorkerRequest = { id, job }
        worker.postMessage(request, transfer)
        pending.set(id, { resolve: resolve as Pending['resolve'], reject })
      })
    },
    async terminate() {
      await worker.terminate()
    },
  }
}
