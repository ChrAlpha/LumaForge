import { describe, expect, it } from 'vitest'

import type { LmfgWorker } from '../runtime/worker-client'
import type { WorkerJob } from '../runtime/worker-protocol'
import {
  createMemoryJpegRowSink,
  createWorkerJpegRowSink,
} from '../services/jpeg-file-sink'
import { createJpegJobHost } from './jpeg-jobs'

type JpegJob = Extract<WorkerJob, { kind: `jpeg.${string}` }>

const FRAME = { width: 24, height: 16, quality: 0.98 }

/**
 * A worker that runs its JPEG jobs on this thread one at a time, cloning
 * each message and reply with its transfer list as `postMessage` does.
 */
function inThreadWorker(): LmfgWorker {
  const runJpegJob = createJpegJobHost()
  let chain: Promise<unknown> = Promise.resolve()
  return {
    run(job, transfer = []) {
      const sent = structuredClone(job, { transfer: [...transfer] }) as JpegJob
      const reply = chain.then(async () => {
        const outcome = await runJpegJob(sent)
        return structuredClone(outcome.result, {
          transfer: outcome.transfer ?? [],
        })
      })
      chain = reply.catch(() => undefined)
      return reply as never
    },
    terminate: async () => undefined,
  }
}

/** `rowCount` rows of the frame with bytes that vary row to row. */
function rows(seed: number, rowCount: number): Uint8Array {
  const out = new Uint8Array(FRAME.width * rowCount * 3)
  for (let i = 0; i < out.length; i++) out[i] = (i * 31 + seed * 97) % 251
  return out
}

describe('createWorkerJpegRowSink', () => {
  it('encodes the JPEG the memory sink encodes, taking the buffers of whole rows', async () => {
    const chunks: Array<[Uint8Array, number]> = [
      [rows(1, 6), 6],
      [rows(2, 6), 6],
      [rows(3, 4), 4],
    ]
    const local = createMemoryJpegRowSink().createSession(FRAME)
    for (const [chunk, rowCount] of chunks)
      await local.writeRows(new Uint8Array(chunk), rowCount)
    const expected = await local.close()

    const remote =
      createWorkerJpegRowSink(inThreadWorker()).createSession(FRAME)
    const whole = new Uint8Array(chunks[0][0])
    const view = new Uint8Array(chunks[1][0].length + 8).subarray(4, -4)
    view.set(chunks[1][0])
    await remote.writeRows(whole, 6)
    await remote.writeRows(view, 6)
    await remote.writeRows(new Uint8Array(chunks[2][0]), 4)
    const output = await remote.close()

    expect(output).toMatchObject({ kind: 'bytes', bytes: expected.bytes })
    // Rows spanning their buffer are transferred; a view of a larger one is copied.
    expect(whole.byteLength).toBe(0)
    expect(view).toEqual(chunks[1][0])
  })

  it('releases the session it aborts on the worker', async () => {
    const worker = inThreadWorker()
    const session = createWorkerJpegRowSink(worker).createSession(FRAME)
    await session.writeRows(rows(1, 6), 6)
    await session.abort()

    await expect(
      worker.run({
        kind: 'jpeg.rows',
        session: 0,
        rows: rows(2, 6),
        rowCount: 6,
      }),
    ).rejects.toThrow('JPEG worker session 0 is not open.')
  })
})
