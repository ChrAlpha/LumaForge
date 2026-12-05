import { MessageChannel } from 'node:worker_threads'

import {
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import type {
  LumaRawProcessedWindow,
  LumaRawProcessedWindowRequest,
} from '@lumaforge/luma-raw-runtime'
import type { LumaRawNodeRuntime } from '@lumaforge/luma-raw-runtime/node'
import type {
  ExportStripPlan,
  PreparedExportStrip,
} from '@lumaforge/render-engine/export'
import { createExportStripPreparer } from '@lumaforge/render-engine/export'
import { describe, expect, it } from 'vitest'

import type { WorkerJob } from '../runtime/worker-protocol'
import { createJobServer } from './job-server'
import { createRawJobHost } from './raw-jobs'
import { createStripJobHost } from './strip-jobs'

const FRAME = { width: 8, height: 10 }

function patternedWindow(
  request: LumaRawProcessedWindowRequest,
): LumaRawProcessedWindow {
  const { width, height, x, y } = request.outputRect
  const data = new Uint16Array(width * height * 3)
  for (let index = 0; index < data.length; index += 1) {
    data[index] = ((x + y) * 7919 + index * 104_729) % 65_536
  }
  return {
    rect: request.outputRect,
    workingSpace: 'linear-prophoto-rgb',
    data,
    width,
    height,
    stride: width * 3,
    normalized: false,
    orientationApplied: true,
    colorApplied: true,
    warnings: [],
  }
}

/**
 * A RAW worker's job server on one end of a channel, hosting one session
 * that serves patterned windows and records the strip each was read for.
 */
async function servedReader() {
  const reads: Array<{ y: number; strip: number }> = []
  const session = {
    sessionId: 'session-1',
    probe: {},
    timings: {},
    readProcessedWindow: async (request: LumaRawProcessedWindowRequest) =>
      patternedWindow(request),
    dispose: () => undefined,
  }
  const runtime = {
    init: async () => ({}),
    openSession: async () => session,
    dispose: () => undefined,
  } as unknown as LumaRawNodeRuntime
  const runRawJob = createRawJobHost(async () => runtime)
  await runRawJob({
    kind: 'raw.open',
    memoryProfile: 'desktop',
    data: new Uint8Array(0),
    options: {},
  })
  const serve = createJobServer(async (job: WorkerJob) => {
    if (job.kind === 'raw.window')
      reads.push({ y: job.request.outputRect.y, strip: job.strip })
    return runRawJob(job as Parameters<typeof runRawJob>[0])
  })
  const connect = () => {
    const { port1, port2 } = new MessageChannel()
    serve(port1)
    return { port: port2, sessionId: 'session-1', far: port1 }
  }
  return { reads, connect }
}

describe('createStripJobHost', () => {
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    intensity: 1,
    look: null,
    userExposureEv: 0.5,
  })
  if (!graph.supported) throw new Error(graph.message)
  const plan: ExportStripPlan = {
    source: FRAME,
    graph,
    geometry: null,
    gainMap: true,
    stripRows: 4,
  }
  const strips = [0, 4].map((y) => ({ x: 0, y, width: FRAME.width, height: 4 }))

  it('colors each strip as the export prepares it, reading its windows through the reader port', async () => {
    const reader = await servedReader()
    const run = createStripJobHost()
    const { far, ...connected } = reader.connect()
    await run({ kind: 'strips.plan', plan, reader: connected })

    const expected = createExportStripPreparer(
      plan,
      async (request) => patternedWindow(request),
      new AbortController().signal,
    )
    for (const [index, output] of strips.entries()) {
      const outcome = await run({ kind: 'strips.prepare', output, index })
      const prepared = outcome.result as PreparedExportStrip
      expect(prepared.index).toBe(index)
      expect(prepared.rows).toEqual((await expected(output, index)).rows)
      expect(outcome.transfer).toEqual(
        prepared.rows.flatMap((rows) => [
          rows.bytes.buffer,
          rows.gainMap!.buffer,
        ]),
      )
    }
    // Each window is read for the strip it belongs to.
    expect(reader.reads).toEqual([
      { y: 0, strip: 0 },
      { y: 4, strip: 1 },
    ])
    far.close()
  })

  it('closes the port of the previous plan when the next one comes', async () => {
    const reader = await servedReader()
    const run = createStripJobHost()
    const { far: first, ...firstReader } = reader.connect()
    const closed = new Promise((resolve) => first.once('close', resolve))
    await run({ kind: 'strips.plan', plan, reader: firstReader })
    const { far: second, ...secondReader } = reader.connect()
    await run({ kind: 'strips.plan', plan, reader: secondReader })

    await closed
    const outcome = await run({
      kind: 'strips.prepare',
      output: strips[1],
      index: 1,
    })
    expect((outcome.result as PreparedExportStrip).index).toBe(1)
    expect(reader.reads).toEqual([{ y: 4, strip: 1 }])
    second.close()
  })

  it('refuses a strip before any plan', async () => {
    const run = createStripJobHost()

    await expect(
      run({ kind: 'strips.prepare', output: strips[0], index: 0 }),
    ).rejects.toThrow('has no export plan')
  })
})
