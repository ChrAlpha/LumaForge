// An lmfg worker thread. It renders row bands of shared frames, encodes and
// summarizes rendered frames, hosts the sessions of a RAW runtime, whose
// export strips it reads and colors, and encodes the JPEG sessions it is
// sent rows for (an export's gain map), one job at a time. Each job runs the
// code the main thread runs without workers, so outputs stay byte-identical
// whichever thread produced them.

import { parentPort } from 'node:worker_threads'

import type { LumaJpegNodeRuntime } from '@lumaforge/luma-jpeg-runtime/node'
import { createLumaJpegRuntimeForNode } from '@lumaforge/luma-jpeg-runtime/node'
import { createLumaRawRuntimeForNode } from '@lumaforge/luma-raw-runtime/node'

import type {
  WorkerJob,
  WorkerReply,
  WorkerRequest,
} from '../runtime/worker-protocol'
import { serializeError } from '../runtime/worker-protocol'
import { finishFrame, renderBand } from '../services/candidate-pool'
import { createJpegJobHost } from './jpeg-jobs'
import type { JobOutcome } from './raw-jobs'
import { createRawJobHost } from './raw-jobs'

const port = parentPort
if (!port) {
  throw new Error('lmfg-worker must run inside a worker thread')
}

let jpeg: Promise<LumaJpegNodeRuntime> | null = null
const runRawJob = createRawJobHost((memoryProfile) =>
  createLumaRawRuntimeForNode({ memoryProfile }),
)
const runJpegJob = createJpegJobHost()

async function runJob(job: WorkerJob): Promise<JobOutcome> {
  switch (job.kind) {
    case 'band':
      renderBand(job)
      return { result: null }
    case 'finish': {
      jpeg ??= createLumaJpegRuntimeForNode()
      const encoder = await jpeg
      const finished = await finishFrame({
        rgba: new Uint8ClampedArray(job.rgba),
        width: job.width,
        height: job.height,
        quality: job.quality,
        tile: job.tile,
        createEncoder: (options) => encoder.createEncoder(options),
      })
      const transfer = [finished.jpeg.buffer as ArrayBuffer]
      if (finished.summary)
        transfer.push(finished.summary.tile.rgba.buffer as ArrayBuffer)
      return { result: finished, transfer }
    }
    case 'jpeg.open':
    case 'jpeg.rows':
    case 'jpeg.close':
    case 'jpeg.abort':
      return runJpegJob(job)
    default:
      return runRawJob(job)
  }
}

let chain: Promise<void> = Promise.resolve()
port.on('message', ({ id, job }: WorkerRequest) => {
  chain = chain.then(async () => {
    let outcome: JobOutcome
    try {
      outcome = await runJob(job)
    } catch (error) {
      port.postMessage({
        id,
        ok: false,
        error: serializeError(error),
      } satisfies WorkerReply)
      return
    }
    port.postMessage(
      { id, ok: true, result: outcome.result } satisfies WorkerReply,
      outcome.transfer ?? [],
    )
    // Work after the reply (a strip read ahead) holds the next job back.
    await outcome.after?.()
  })
})
