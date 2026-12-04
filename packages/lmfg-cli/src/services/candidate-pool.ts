import { availableParallelism } from 'node:os'

import type { SupportedExportColorGraphDescriptor } from '@lumaforge/luma-color-runtime'
import type { PreviewJpegEncoderFactory } from '@lumaforge/render-engine/preview'
import {
  encodePreviewFrameToJpeg,
  renderCpuPreviewFrame,
} from '@lumaforge/render-engine/preview'

import { LmfgError } from '../protocol/errors'
import type { LmfgRuntime } from '../runtime/node-runtime'
import type { MemoryProfile } from '../runtime/versions'
import type { LmfgWorker } from '../runtime/worker-client'
import { startLmfgWorker } from '../runtime/worker-client'
import type {
  CandidateSummary,
  FinishedFrame,
  SharedFrame,
  TileSize,
  WorkerJob,
} from '../runtime/worker-protocol'
import { downsampleRgba } from './contact-sheet'
import { computeImageMetrics } from './metrics'
import { sha256Hex } from './sha256'

export const MAX_CONCURRENCY = 64
const AUTO_CONCURRENCY_CAP = 8

/** The row band the engine's CPU preview renders a frame in. */
export const PREVIEW_ROW_SLICE = 32

export type CandidateTask = {
  graph: SupportedExportColorGraphDescriptor
  quality: number
}

type SummaryFor<Tile extends TileSize | null> = Tile extends TileSize
  ? CandidateSummary
  : null

export type CandidateOutput<Tile extends TileSize | null = TileSize> = {
  index: number
  width: number
  height: number
  jpeg: Uint8Array
  sha256: string
  /** Metrics and the sheet tile; null when the render asked for no tile. */
  summary: SummaryFor<Tile>
  timings: { render_ms: number; encode_ms: number }
}

export type RenderCandidatesInput<Tile extends TileSize | null> = {
  frame: { data: Uint16Array; width: number; height: number }
  tasks: readonly CandidateTask[]
  /** The tile each candidate is summarized at; null renders no summary. */
  tile: Tile
  signal?: AbortSignal
}

/**
 * Renders candidates of one decoded frame. The worker threads start with the
 * pool, so they load while the frame decodes; `close` ends them.
 */
export type CandidatePool = {
  /** Worker threads rendering (1 when candidates render on this thread). */
  readonly concurrency: number
  render: <Tile extends TileSize | null>(
    input: RenderCandidatesInput<Tile>,
  ) => AsyncIterable<CandidateOutput<Tile>>
  close: () => Promise<void>
}

export type ConcurrencyRequest = number | 'auto'

export function parseConcurrency(value: string): ConcurrencyRequest {
  if (value === 'auto') return 'auto'
  const parsed = Number.parseInt(value, 10)
  if (
    !Number.isFinite(parsed) ||
    parsed <= 0 ||
    parsed > MAX_CONCURRENCY ||
    String(parsed) !== value.trim()
  ) {
    throw new LmfgError('args.invalid', {
      message: `--concurrency must be "auto" or an integer between 1 and ${MAX_CONCURRENCY}, got ${JSON.stringify(value)}.`,
    })
  }
  return parsed
}

/**
 * Worker threads a render uses. `auto` keeps one core free, caps at eight
 * (JPEG encode and color math stop scaling well past that on a shared
 * frame), and stays on this thread on the low-memory profile unless a number
 * was given explicitly. Every candidate splits into row bands across the
 * workers, so one candidate keeps them all busy.
 */
export function resolveConcurrency(input: {
  requested: ConcurrencyRequest
  memoryProfile: MemoryProfile
  parallelism?: number
}): number {
  if (input.requested === 'auto') {
    if (input.memoryProfile === 'low-memory') return 1
    const cores = input.parallelism ?? availableParallelism()
    return Math.max(1, Math.min(cores - 1, AUTO_CONCURRENCY_CAP))
  }
  return Math.max(1, input.requested)
}

export function shareFrame(frame: {
  data: Uint16Array
  width: number
  height: number
}): SharedFrame {
  const buffer = new SharedArrayBuffer(frame.data.byteLength)
  new Uint16Array(buffer).set(frame.data)
  return { buffer, width: frame.width, height: frame.height }
}

/**
 * How many bands each candidate renders in. Candidates that fill whole
 * rounds of the workers render whole, each encoded by the worker that
 * rendered it; the ones left over split so their round keeps every worker
 * busy too.
 */
export function planBandCounts(candidates: number, workers: number): number[] {
  const leftover = candidates % workers
  const whole = candidates - leftover
  return Array.from({ length: candidates }, (_, index) =>
    index < whole ? 1 : Math.ceil(workers / leftover),
  )
}

/**
 * Splits a frame into `count` bands of rows or fewer, each a whole number of
 * the engine's row bands, so every band renders exactly as the serial
 * render renders those rows.
 */
export function planBands(
  height: number,
  count: number,
): Array<{ start: number; end: number }> {
  const rows = Math.ceil(height / count / PREVIEW_ROW_SLICE) * PREVIEW_ROW_SLICE
  const bands: Array<{ start: number; end: number }> = []
  for (let start = 0; start < height; start += rows) {
    bands.push({ start, end: Math.min(height, start + rows) })
  }
  return bands
}

/** Renders one band of a shared frame into the frame's shared RGBA. */
export function renderBand(job: Extract<WorkerJob, { kind: 'band' }>): void {
  const { frame, start, end } = job
  const samplesPerRow = frame.width * 3
  const rgba = renderCpuPreviewFrame({
    data: new Uint16Array(
      frame.buffer,
      start * samplesPerRow * Uint16Array.BYTES_PER_ELEMENT,
      (end - start) * samplesPerRow,
    ),
    width: frame.width,
    height: end - start,
    graph: job.graph,
  })
  new Uint8ClampedArray(job.rgba).set(rgba, start * frame.width * 4)
}

/** Encodes a rendered frame and, given a tile, its metrics and sheet tile. */
export async function finishFrame(input: {
  rgba: Uint8ClampedArray
  width: number
  height: number
  quality: number
  tile: TileSize | null
  createEncoder: PreviewJpegEncoderFactory
}): Promise<FinishedFrame> {
  const { rgba, width, height, tile } = input
  const start = performance.now()
  const jpeg = (await encodePreviewFrameToJpeg(input.createEncoder, {
    rgba,
    width,
    height,
    quality: input.quality,
  })) as Uint8Array
  const encode_ms = performance.now() - start
  return {
    jpeg,
    sha256: sha256Hex(jpeg),
    summary: tile && {
      metrics: computeImageMetrics(rgba, width, height),
      tile: {
        rgba: downsampleRgba(rgba, width, height, tile.width, tile.height),
        width: tile.width,
        height: tile.height,
      },
    },
    encode_ms,
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? new Error('CANDIDATE_RENDER_ABORTED')
  }
}

/** Starts the pool a render's resolved concurrency asks for. */
export function startCandidatePool(input: {
  runtime: LmfgRuntime
  concurrency: number
}): CandidatePool {
  const script = input.runtime.workers?.script
  if (!script || input.concurrency <= 1) {
    return {
      concurrency: 1,
      render: (render) => renderInline(input.runtime, render),
      close: async () => undefined,
    }
  }
  const workers: LmfgWorker[] = []
  try {
    for (let started = 0; started < input.concurrency; started += 1) {
      workers.push(startLmfgWorker(script))
    }
  } catch (error) {
    // A thread that cannot start ends the ones already running.
    for (const worker of workers) void worker.terminate()
    throw error
  }
  return {
    concurrency: workers.length,
    render: (render) => renderOnWorkers(workers, render),
    async close() {
      await Promise.all(workers.map((worker) => worker.terminate()))
    },
  }
}

// The same render and finish the workers run, one candidate at a time.
async function* renderInline<Tile extends TileSize | null>(
  runtime: LmfgRuntime,
  input: RenderCandidatesInput<Tile>,
): AsyncGenerator<CandidateOutput<Tile>> {
  const { data, width, height } = input.frame
  for (const [index, task] of input.tasks.entries()) {
    throwIfAborted(input.signal)
    const renderStart = performance.now()
    const rgba = renderCpuPreviewFrame({
      data,
      width,
      height,
      graph: task.graph,
    })
    const render_ms = performance.now() - renderStart
    const jpeg = await runtime.jpeg()
    const finished = await finishFrame({
      rgba,
      width,
      height,
      quality: task.quality,
      tile: input.tile,
      createEncoder: (options) => jpeg.createEncoder(options),
    })
    yield {
      index,
      width,
      height,
      jpeg: finished.jpeg,
      sha256: finished.sha256,
      summary: finished.summary as SummaryFor<Tile>,
      timings: { render_ms, encode_ms: finished.encode_ms },
    }
  }
  throwIfAborted(input.signal)
}

function candidateFailure(index: number, error: unknown): LmfgError {
  if (error instanceof LmfgError) return error
  return new LmfgError('render.failed', {
    message: `Candidate ${index + 1} failed: ${error instanceof Error ? error.message : String(error)}`,
    details:
      error instanceof Error && error.stack
        ? { stack: error.stack }
        : undefined,
    cause: error,
  })
}

type CandidateRender = {
  rgba: SharedArrayBuffer
  bandsLeft: number
  startedAt: number
  render_ms: number
}

/**
 * Every candidate's bands go to the free workers in candidate order, and a
 * candidate whose bands are all rendered is finished before any further
 * band starts, so candidates complete close to their order and few hold a
 * rendered frame at once. Outputs arrive as they complete.
 */
async function* renderOnWorkers<Tile extends TileSize | null>(
  workers: readonly LmfgWorker[],
  input: RenderCandidatesInput<Tile>,
): AsyncGenerator<CandidateOutput<Tile>> {
  const frame = shareFrame(input.frame)
  const { width, height } = frame
  const bandsOf = planBandCounts(input.tasks.length, workers.length).map(
    (count) => planBands(height, count),
  )
  const queuedBands = bandsOf.flatMap((bands, index) =>
    bands.map((band) => ({ index, band })),
  )
  const renders = new Map<number, CandidateRender>()
  const rendered: number[] = []
  const finished: Array<CandidateOutput<Tile>> = []
  const idle = [...workers]
  let completed = 0
  let failure: unknown = null
  let wake: (() => void) | null = null

  const notify = () => {
    const resolve = wake
    wake = null
    resolve?.()
  }
  const fail = (error: unknown) => {
    failure ??= error
    notify()
  }

  const dispatch = () => {
    while (idle.length > 0) {
      if (failure) return
      const index = rendered.shift()
      if (index !== undefined) {
        finish(idle.pop()!, index)
        continue
      }
      const queued = queuedBands.shift()
      if (!queued) return
      renderBandOn(idle.pop()!, queued.index, queued.band)
    }
  }
  const release = (worker: LmfgWorker) => {
    idle.push(worker)
    dispatch()
  }

  function renderBandOn(
    worker: LmfgWorker,
    index: number,
    band: { start: number; end: number },
  ) {
    let render = renders.get(index)
    if (!render) {
      render = {
        rgba: new SharedArrayBuffer(width * height * 4),
        bandsLeft: bandsOf[index].length,
        startedAt: performance.now(),
        render_ms: 0,
      }
      renders.set(index, render)
    }
    const state = render
    worker
      .run({
        kind: 'band',
        frame,
        graph: input.tasks[index].graph,
        start: band.start,
        end: band.end,
        rgba: state.rgba,
      })
      .then(
        () => {
          state.bandsLeft -= 1
          if (state.bandsLeft === 0) {
            state.render_ms = performance.now() - state.startedAt
            rendered.push(index)
          }
          release(worker)
        },
        (error: unknown) => fail(candidateFailure(index, error)),
      )
  }

  function finish(worker: LmfgWorker, index: number) {
    const state = renders.get(index)!
    renders.delete(index)
    worker
      .run({
        kind: 'finish',
        rgba: state.rgba,
        width,
        height,
        quality: input.tasks[index].quality,
        tile: input.tile,
      })
      .then(
        (output) => {
          finished.push({
            index,
            width,
            height,
            jpeg: output.jpeg,
            sha256: output.sha256,
            summary: output.summary as SummaryFor<Tile>,
            timings: {
              render_ms: state.render_ms,
              encode_ms: output.encode_ms,
            },
          })
          completed += 1
          notify()
          release(worker)
        },
        (error: unknown) => fail(candidateFailure(index, error)),
      )
  }

  const onAbort = () => {
    fail(input.signal?.reason ?? new Error('CANDIDATE_RENDER_ABORTED'))
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (input.signal?.aborted) onAbort()
    dispatch()
    for (;;) {
      if (failure) throw failure
      if (finished.length > 0) {
        yield finished.shift()!
        continue
      }
      if (completed >= input.tasks.length) break
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
  }
}
