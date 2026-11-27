import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import type {
  CandidateWorkerRequest,
  CandidateWorkerResponse,
} from './candidate-pool'
import {
  parseConcurrency,
  renderCandidates,
  resolveConcurrency,
  shareFrame,
} from './candidate-pool'

/**
 * A stand-in worker that speaks the pool protocol without WASM: it echoes a
 * JPEG made of the candidate index and can be told to fail or stall.
 */
const FAKE_WORKER = `
import { parentPort, threadId, workerData } from 'node:worker_threads'
const frame = new Uint16Array(workerData.frame.buffer)
parentPort.on('message', async (request) => {
  const gate = request.graph.gate
  if (gate) {
    Atomics.store(gate, 0, threadId)
    Atomics.notify(gate, 0)
    await Atomics.waitAsync(gate, 1, 0).value
  }
  if (request.graph.fail) {
    parentPort.postMessage({ type: 'error', index: request.index, message: 'boom' })
    return
  }
  const jpeg = new Uint8Array([0xff, 0xd8, request.index, frame[0] & 0xff, 0xff, 0xd9])
  parentPort.postMessage({
    type: 'done',
    index: request.index,
    width: workerData.frame.width,
    height: workerData.frame.height,
    jpeg,
    sha256: 'sha-' + request.index,
    metrics: { schema: 'lmfg.metrics.v1', width: 1, height: 1, sampled_pixels: 1,
      luma: { mean: 0, p1: 0, p50: 0, p99: 0, clipped_highlight_ratio: 0, clipped_shadow_ratio: 0 },
      chroma: { mean_saturation: 0, colorfulness: 0 }, histogram: { bins: 1, luma: [1] }, approximate: false },
    tile: { rgba: new Uint8ClampedArray(4), width: 1, height: 1 },
  }, [jpeg.buffer])
})
parentPort.postMessage({ type: 'ready' })
`

let dir: string
let workerScript: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lmfg-pool-'))
  workerScript = join(dir, 'fake-worker.mjs')
  await writeFile(workerScript, FAKE_WORKER)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const frame = {
  data: new Uint16Array([7, 8, 9, 10, 11, 12]),
  width: 2,
  height: 1,
}
const graph = (extra: Record<string, unknown> = {}) =>
  ({
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    lutProfile: null,
    steps: [],
    ...extra,
  }) as never

/** The worker announces its thread in word 0 and waits for word 1 to open. */
function candidateGate() {
  const state = new Int32Array(
    new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT),
  )
  return {
    state,
    async worker() {
      await Atomics.waitAsync(state, 0, 0).value
      return Atomics.load(state, 0)
    },
    finish() {
      Atomics.store(state, 1, 1)
      Atomics.notify(state, 1)
    },
  }
}

/** Observe the pool's side of the real worker protocol, including messages queued on a busy worker. */
function observePoolLimit(limit: number) {
  const dispatched: number[] = []
  const completed: number[] = []
  const onMessage = (response: CandidateWorkerResponse) => {
    if (response.type === 'done') completed.push(response.index)
  }
  const postMessage = Worker.prototype.postMessage
  const spy = vi
    .spyOn(Worker.prototype, 'postMessage')
    .mockImplementation(function (
      this: Worker,
      request: CandidateWorkerRequest,
      transfers,
    ) {
      // Count a reply before the pool's handler can refill that slot.
      if (!this.listeners('message').includes(onMessage)) {
        this.prependListener('message', onMessage)
      }
      dispatched.push(request.index)
      // An over-dispatch must still reach the gate so the test can drain the pool.
      expect
        .soft(
          dispatched.length - completed.length,
          `in flight at dispatch of candidate ${request.index}`,
        )
        .toBeLessThanOrEqual(limit)
      postMessage.call(this, request, transfers)
    })
  onTestFinished(() => spy.mockRestore())
  return { dispatched, completed }
}

function collect(run: {
  results: AsyncIterable<{ index: number; jpeg: Uint8Array }>
}) {
  return (async () => {
    const seen: number[] = []
    for await (const result of run.results) {
      expect(result.jpeg[2]).toBe(result.index)
      expect(result.jpeg[3]).toBe(frame.data[0])
      seen.push(result.index)
    }
    return seen
  })()
}

describe('parseConcurrency / resolveConcurrency', () => {
  it('accepts auto and bounded integers', () => {
    expect(parseConcurrency('auto')).toBe('auto')
    expect(parseConcurrency('3')).toBe(3)
    for (const bad of ['0', '-1', '65', '2.5', 'two', '']) {
      expect(() => parseConcurrency(bad)).toThrow(
        expect.objectContaining({ code: 'args.invalid', exitCode: 2 }),
      )
    }
  })

  it('keeps a core free, caps at eight, and stays serial on low-memory', () => {
    expect(
      resolveConcurrency({
        requested: 'auto',
        candidates: 64,
        memoryProfile: 'desktop',
        parallelism: 16,
      }),
    ).toBe(8)
    expect(
      resolveConcurrency({
        requested: 'auto',
        candidates: 64,
        memoryProfile: 'desktop',
        parallelism: 4,
      }),
    ).toBe(3)
    expect(
      resolveConcurrency({
        requested: 'auto',
        candidates: 2,
        memoryProfile: 'desktop',
        parallelism: 16,
      }),
    ).toBe(2)
    expect(
      resolveConcurrency({
        requested: 'auto',
        candidates: 64,
        memoryProfile: 'low-memory',
        parallelism: 16,
      }),
    ).toBe(1)
    expect(
      resolveConcurrency({
        requested: 6,
        candidates: 64,
        memoryProfile: 'low-memory',
      }),
    ).toBe(6)
    expect(
      resolveConcurrency({
        requested: 6,
        candidates: 2,
        memoryProfile: 'desktop',
      }),
    ).toBe(2)
  })
})

describe('shareFrame', () => {
  it('copies the frame into shared memory once', () => {
    const shared = shareFrame(frame)
    expect(shared.buffer).toBeInstanceOf(SharedArrayBuffer)
    expect([...new Uint16Array(shared.buffer)]).toEqual([...frame.data])
    expect(shared.width).toBe(2)
  })
})

describe('renderCandidates', () => {
  it('runs every candidate once on the shared frame and refills each free slot', async () => {
    const gates = Array.from({ length: 7 }, candidateGate)
    const tasks = gates.map((gate) => ({
      graph: graph({ gate: gate.state }),
      quality: 0.8,
    }))
    const run = renderCandidates({
      frame,
      tasks,
      tile: { width: 1, height: 1 },
      concurrency: 3,
      workerScript,
      createEncoder: () => {
        throw new Error('inline path must not run')
      },
    })
    expect(run.concurrency).toBe(3)
    const messages = observePoolLimit(run.concurrency)
    const results = collect(run)
    try {
      const workers = await Promise.all(
        gates.slice(0, 3).map((gate) => gate.worker()),
      )
      expect(new Set(workers).size).toBe(3)

      // Two workers stay busy. Only the worker we release can take the next job.
      let running = 1
      for (let next = 3; next < gates.length; next++) {
        gates[running]!.finish()
        expect(await gates[next]!.worker()).toBe(workers[1])
        running = next
      }
    } finally {
      for (const gate of gates) gate.finish()
    }
    expect((await results).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(messages.dispatched).toHaveLength(tasks.length)
    expect(messages.completed).toHaveLength(tasks.length)
  })

  it('never exceeds the candidate count and falls back inline without a worker script', () => {
    const run = renderCandidates({
      frame,
      tasks: [{ graph: graph(), quality: 0.8 }],
      tile: { width: 1, height: 1 },
      concurrency: 4,
      workerScript,
      createEncoder: () => {
        throw new Error('unused')
      },
    })
    expect(run.concurrency).toBe(1)
    const inline = renderCandidates({
      frame,
      tasks: [
        { graph: graph(), quality: 0.8 },
        { graph: graph(), quality: 0.8 },
      ],
      tile: { width: 1, height: 1 },
      concurrency: 2,
      workerScript: null,
      createEncoder: () => {
        throw new Error('unused')
      },
    })
    expect(inline.concurrency).toBe(1)
  })

  it('surfaces a candidate failure as render.failed and stops the pool', async () => {
    const run = renderCandidates({
      frame,
      tasks: [
        { graph: graph(), quality: 0.8 },
        { graph: graph({ fail: true }), quality: 0.8 },
        { graph: graph(), quality: 0.8 },
      ],
      tile: { width: 1, height: 1 },
      concurrency: 2,
      workerScript,
      createEncoder: () => {
        throw new Error('unused')
      },
    })
    await expect(collect(run)).rejects.toMatchObject({
      code: 'render.failed',
      exitCode: 7,
      message: expect.stringContaining('Candidate 2 failed: boom'),
    })
  })

  it('stops on abort with the signal reason', async () => {
    const controller = new AbortController()
    const gate = candidateGate()
    const run = renderCandidates({
      frame,
      tasks: [0, 1, 2, 3].map(() => ({
        graph: graph({ gate: gate.state }),
        quality: 0.8,
      })),
      tile: { width: 1, height: 1 },
      concurrency: 2,
      workerScript,
      createEncoder: () => {
        throw new Error('unused')
      },
      signal: controller.signal,
    })
    const results = collect(run)
    await gate.worker()
    controller.abort(new Error('Stopped the candidate run.'))
    await expect(results).rejects.toThrow('Stopped the candidate run.')
  })
  it('fails with render.failed when a worker crashes before it is ready', async () => {
    const crashing = join(dir, 'crash-worker.mjs')
    await writeFile(crashing, "throw new Error('boot failure')\n")
    const run = renderCandidates({
      frame,
      tasks: [
        { graph: graph(), quality: 0.8 },
        { graph: graph(), quality: 0.8 },
      ],
      tile: { width: 1, height: 1 },
      concurrency: 2,
      workerScript: crashing,
      createEncoder: () => {
        throw new Error('unused')
      },
    })
    await expect(collect(run)).rejects.toMatchObject({
      code: 'render.failed',
      exitCode: 7,
    })
  })
})
