import type { MessagePort, Transferable } from 'node:worker_threads'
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

/** A thread running the jobs it is sent, one at a time. */
export type JobRunner = {
  run: <K extends WorkerJobKind>(
    job: Extract<WorkerJob, { kind: K }>,
    transfer?: readonly Transferable[],
  ) => Promise<WorkerResults[K]>
}

/** One `lmfg-worker` thread. */
export type LmfgWorker = JobRunner & {
  terminate: () => Promise<void>
}

type Pending = {
  resolve: (result: unknown) => void
  reject: (error: unknown) => void
}

/**
 * Sends jobs through `port` and settles each with the reply posted back. A
 * failure rejects every job still pending, and every later one.
 */
function createJobRunner(port: Worker | MessagePort) {
  const pending = new Map<number, Pending>()
  let nextId = 0
  let failure: LmfgError | null = null

  const fail = (error: LmfgError) => {
    failure ??= error
    for (const job of pending.values()) job.reject(failure)
    pending.clear()
  }

  port.on('message', (reply: WorkerReply) => {
    const job = pending.get(reply.id)
    if (!job) return
    pending.delete(reply.id)
    if (reply.ok) job.resolve(reply.result)
    else job.reject(deserializeError(reply.error))
  })
  port.on('messageerror', (error: unknown) => {
    fail(
      new LmfgError('render.failed', {
        message: `Worker message could not be deserialized: ${error instanceof Error ? error.message : String(error)}`,
      }),
    )
  })

  const runner: JobRunner = {
    run(job, transfer = []) {
      if (failure) return Promise.reject(failure)
      const id = nextId
      nextId += 1
      return new Promise((resolve, reject) => {
        const request: WorkerRequest = { id, job }
        port.postMessage(request, transfer)
        pending.set(id, { resolve: resolve as Pending['resolve'], reject })
      })
    },
  }
  return { runner, fail }
}

/**
 * Starts a worker thread on the built `lmfg-worker` script. A job rejects
 * with the error it threw; a crashed or exited thread rejects every job it
 * still held, and every later one, with `render.failed`.
 */
export function startLmfgWorker(script: string): LmfgWorker {
  const worker = new Worker(script)
  const { runner, fail } = createJobRunner(worker)
  worker.on('error', (error: unknown) => {
    fail(
      new LmfgError('render.failed', {
        message: `Worker crashed: ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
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
    ...runner,
    async terminate() {
      await worker.terminate()
    },
  }
}

/**
 * Runs jobs on the thread serving the other end of `port` (a `serve` job).
 * When the port closes, from either end or with that thread, every job it
 * still held, and every later one, rejects with `render.failed`.
 */
export function connectJobPort(port: MessagePort): JobRunner {
  const { runner, fail } = createJobRunner(port)
  port.on('close', () => {
    fail(
      new LmfgError('render.failed', {
        message: 'The worker serving a job port closed it.',
      }),
    )
  })
  return runner
}
