import type { MessagePort } from 'node:worker_threads'

import type {
  WorkerJob,
  WorkerReply,
  WorkerRequest,
} from '../runtime/worker-protocol'
import { serializeError } from '../runtime/worker-protocol'

/**
 * What a job hands back: its result, and work to start once it is sent,
 * which the thread finishes before its next job.
 */
export type JobOutcome = {
  result: unknown
  transfer?: ArrayBuffer[]
  after?: () => Promise<void>
}

type WaitingJob = WorkerRequest & { from: MessagePort }

/** The rank a waiting job runs in: lower first, then the first to arrive. */
function rank({ job }: WaitingJob): number {
  return job.kind === 'raw.window' ? job.strip : -1
}

/** Lets the messages that arrived while a job ran wait beside the rest. */
function settle() {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * Runs the jobs every port it serves sends, one at a time and replying
 * through the port each came from: the first to arrive first, except that
 * window reads for export strips run after every other job, in strip order,
 * the order the export encodes the strips in, whichever thread asked first.
 */
export function createJobServer(
  runJob: (job: WorkerJob) => Promise<JobOutcome>,
) {
  const waiting: WaitingJob[] = []
  let running = false

  function nextJob(): WaitingJob {
    let next = 0
    for (let index = 1; index < waiting.length; index += 1) {
      if (rank(waiting[index]) < rank(waiting[next])) next = index
    }
    return waiting.splice(next, 1)[0]
  }

  async function run({ from, id, job }: WaitingJob) {
    let outcome: JobOutcome
    try {
      outcome = await runJob(job)
    } catch (error) {
      from.postMessage({
        id,
        ok: false,
        error: serializeError(error),
      } satisfies WorkerReply)
      return
    }
    from.postMessage(
      { id, ok: true, result: outcome.result } satisfies WorkerReply,
      outcome.transfer ?? [],
    )
    // Work after the reply (a strip read ahead) holds the next job back.
    await outcome.after?.()
  }

  async function runWaiting() {
    do {
      await settle()
      await run(nextJob())
    } while (waiting.length > 0)
    running = false
  }

  return function serve(from: MessagePort) {
    from.on('message', (request: WorkerRequest) => {
      waiting.push({ ...request, from })
      if (running) return
      running = true
      void runWaiting()
    })
  }
}
