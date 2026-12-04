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

import type { LmfgRuntime } from '../runtime/node-runtime'
import type { LmfgWorker } from '../runtime/worker-client'
import { startLmfgWorker } from '../runtime/worker-client'
import type { WorkerReply, WorkerRequest } from '../runtime/worker-protocol'
import type { CandidatePool } from './candidate-pool'
import {
  parseConcurrency,
  planBandCounts,
  planBands,
  resolveConcurrency,
  shareFrame,
  startCandidatePool,
} from './candidate-pool'

vi.mock('../runtime/worker-client', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../runtime/worker-client')>()
  return { ...actual, startLmfgWorker: vi.fn(actual.startLmfgWorker) }
})

/**
 * A stand-in worker that speaks the worker protocol without WASM. A band
 * writes its candidate's tag plus one into the red channel of its rows and
 * the frame's first sample into green; a finish reads the first and last
 * rows back into a JPEG-shaped echo. A graph can stall a band at a gate or
 * fail it.
 */
const FAKE_WORKER = `
import { parentPort, threadId } from 'node:worker_threads'
parentPort.on('message', async ({ id, job }) => {
  if (job.kind === 'band') {
    const gate = job.graph.gate
    if (gate) {
      Atomics.store(gate, 0, threadId)
      Atomics.notify(gate, 0)
      await Atomics.waitAsync(gate, 1, 0).value
    }
    if (job.graph.fail) {
      parentPort.postMessage({ id, ok: false, error: { name: 'Error', message: 'boom' } })
      return
    }
    const frame = new Uint16Array(job.frame.buffer)
    const rgba = new Uint8ClampedArray(job.rgba)
    for (let p = job.start * job.frame.width; p < job.end * job.frame.width; p++) {
      rgba[p * 4] = job.graph.tag + 1
      rgba[p * 4 + 1] = frame[0] & 0xff
    }
    parentPort.postMessage({ id, ok: true, result: null })
    return
  }
  const rgba = new Uint8ClampedArray(job.rgba)
  const last = (job.height - 1) * job.width * 4
  const jpeg = new Uint8Array([0xff, 0xd8, rgba[0], rgba[last], rgba[1], 0xff, 0xd9])
  parentPort.postMessage({ id, ok: true, result: {
    jpeg,
    sha256: 'sha-' + rgba[0],
    summary: job.tile && { metrics: { schema: 'lmfg.metrics.v1' }, tile: { rgba: new Uint8ClampedArray(4), ...job.tile } },
    encode_ms: 0,
  } }, [jpeg.buffer])
})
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

/** Three bands of 32 rows across three workers. */
const frame = {
  data: new Uint16Array(2 * 96 * 3).fill(7),
  width: 2,
  height: 96,
}
const graph = (tag: number, extra: Record<string, unknown> = {}) =>
  ({
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    lutProfile: null,
    steps: [],
    tag,
    ...extra,
  }) as never

function runtimeFor(script: string | null): LmfgRuntime {
  return {
    memoryProfile: 'desktop',
    workers: script
      ? { script, raw: vi.fn(), probeExportCapability: vi.fn() }
      : null,
    raw: vi.fn(),
    jpeg: vi.fn(),
    dispose: vi.fn(),
  }
}

function startPool(concurrency: number, script = workerScript) {
  const pool = startCandidatePool({ runtime: runtimeFor(script), concurrency })
  onTestFinished(() => pool.close())
  return pool
}

/** The worker announces its thread in word 0 and waits for word 1 to open. */
function bandGate() {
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

/** Every job the pool sends, and whether a worker ever held two at once. */
function observeJobs() {
  const jobs: WorkerRequest['job'][] = []
  const outstanding = new Map<Worker, number>()
  let overlapped = false
  const postMessage = Worker.prototype.postMessage
  const spy = vi
    .spyOn(Worker.prototype, 'postMessage')
    .mockImplementation(function (
      this: Worker,
      request: WorkerRequest,
      transfers,
    ) {
      if (!outstanding.has(this)) {
        // Count a reply before the pool's handler can hand out the next job.
        this.prependListener('message', (_reply: WorkerReply) => {
          outstanding.set(this, outstanding.get(this)! - 1)
        })
      }
      const held = (outstanding.get(this) ?? 0) + 1
      if (held > 1) overlapped = true
      outstanding.set(this, held)
      jobs.push(request.job)
      postMessage.call(this, request, transfers)
    })
  onTestFinished(() => spy.mockRestore())
  return { jobs, overlapped: () => overlapped }
}

function collect(
  pool: CandidatePool,
  tasks: Array<{ graph: never; quality: number }>,
  signal?: AbortSignal,
) {
  return (async () => {
    const seen: number[] = []
    const results = pool.render({
      frame,
      tasks,
      tile: { width: 1, height: 1 },
      signal,
    })
    for await (const result of results) {
      // The first and last rows were both rendered.
      expect([...result.jpeg.subarray(2, 5)]).toEqual([
        result.index + 1,
        result.index + 1,
        frame.data[0],
      ])
      expect(result.summary.tile).toMatchObject({ width: 1, height: 1 })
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
    const resolve = (
      requested: number | 'auto',
      memoryProfile: 'desktop' | 'low-memory',
      parallelism?: number,
    ) => resolveConcurrency({ requested, memoryProfile, parallelism })
    expect(resolve('auto', 'desktop', 16)).toBe(8)
    expect(resolve('auto', 'desktop', 4)).toBe(3)
    expect(resolve('auto', 'desktop', 1)).toBe(1)
    expect(resolve('auto', 'low-memory', 16)).toBe(1)
    expect(resolve(6, 'low-memory')).toBe(6)
    expect(resolve(6, 'desktop', 2)).toBe(6)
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

describe('planBandCounts', () => {
  it('renders whole rounds whole and splits the rest across the workers', () => {
    expect(planBandCounts(1, 8)).toEqual([8])
    expect(planBandCounts(2, 8)).toEqual([4, 4])
    expect(planBandCounts(8, 8)).toEqual(Array.from({ length: 8 }).fill(1))
    expect(planBandCounts(9, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 8])
    expect(planBandCounts(11, 4)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2])
  })
})

describe('planBands', () => {
  it('cuts the bands in whole engine row bands', () => {
    expect(planBands(96, 3)).toEqual([
      { start: 0, end: 32 },
      { start: 32, end: 64 },
      { start: 64, end: 96 },
    ])
    const bands = planBands(1369, 8)
    expect(bands).toHaveLength(8)
    expect(bands.every(({ start }) => start % 32 === 0)).toBe(true)
    expect(bands.at(-1)).toEqual({ start: 1344, end: 1369 })
    expect(planBands(10, 8)).toEqual([{ start: 0, end: 10 }])
  })
})

describe('startCandidatePool', () => {
  it('renders every band once and finishes each candidate after its bands', async () => {
    const pool = startPool(3)
    expect(pool.concurrency).toBe(3)
    const observed = observeJobs()
    const tasks = [0, 1, 2, 3].map((tag) => ({
      graph: graph(tag),
      quality: 0.8,
    }))

    expect((await collect(pool, tasks)).sort()).toEqual([0, 1, 2, 3])
    // Three candidates fill a round whole; the fourth splits across all three.
    const bandCounts = [1, 1, 1, 3]
    expect(observed.jobs.filter((job) => job.kind === 'band')).toHaveLength(6)
    for (const [index, job] of observed.jobs.entries()) {
      if (job.kind !== 'finish') continue
      const tag = new Uint8ClampedArray(job.rgba)[0]! - 1
      const candidateBands = observed.jobs.filter(
        (other) =>
          other.kind === 'band' &&
          (other.graph as unknown as { tag: number }).tag === tag,
      )
      expect(candidateBands).toHaveLength(bandCounts[tag]!)
      expect(
        candidateBands.every((band) => observed.jobs.indexOf(band) < index),
      ).toBe(true)
    }
    expect(observed.overlapped()).toBe(false)
  })

  it('renders on this thread without a worker script or at concurrency 1', () => {
    expect(startPool(4, null as never).concurrency).toBe(1)
    expect(startPool(1).concurrency).toBe(1)
  })

  it('ends the workers it started when a later one cannot start', () => {
    const started = {
      run: vi.fn(),
      terminate: vi.fn(async () => undefined),
    } satisfies LmfgWorker
    const failure = Object.assign(new Error('Worker initialization failure'), {
      code: 'ERR_WORKER_INIT_FAILED',
    })
    vi.mocked(startLmfgWorker)
      .mockClear()
      .mockReturnValueOnce(started)
      .mockImplementationOnce(() => {
        throw failure
      })

    expect(() =>
      startCandidatePool({ runtime: runtimeFor(workerScript), concurrency: 3 }),
    ).toThrow(failure)
    expect(startLmfgWorker).toHaveBeenCalledTimes(2)
    expect(started.terminate).toHaveBeenCalledOnce()
  })

  it('surfaces a candidate failure as render.failed', async () => {
    const pool = startPool(2)
    await expect(
      collect(pool, [
        { graph: graph(0), quality: 0.8 },
        { graph: graph(1, { fail: true }), quality: 0.8 },
        { graph: graph(2), quality: 0.8 },
      ]),
    ).rejects.toMatchObject({
      code: 'render.failed',
      exitCode: 7,
      message: expect.stringContaining('Candidate 2 failed: boom'),
    })
  })

  it('stops on abort with the signal reason', async () => {
    const pool = startPool(2)
    const controller = new AbortController()
    const gate = bandGate()
    const results = collect(
      pool,
      [0, 1, 2, 3].map((tag) => ({
        graph: graph(tag, { gate: gate.state }),
        quality: 0.8,
      })),
      controller.signal,
    )
    await gate.worker()
    controller.abort(new Error('Stopped the candidate run.'))
    await expect(results).rejects.toThrow('Stopped the candidate run.')
    gate.finish()
  })

  it('fails with render.failed when a worker crashes on start', async () => {
    const crashing = join(dir, 'crash-worker.mjs')
    await writeFile(crashing, "throw new Error('boot failure')\n")
    const pool = startPool(2, crashing)
    await expect(
      collect(pool, [
        { graph: graph(0), quality: 0.8 },
        { graph: graph(1), quality: 0.8 },
      ]),
    ).rejects.toMatchObject({ code: 'render.failed', exitCode: 7 })
  })
})
