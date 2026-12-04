import type { SupportedExportColorGraphDescriptor } from '@lumaforge/luma-color-runtime'
import { describe, expect, it, vi } from 'vitest'

import { tableLook } from '../manifest/look.fixture'
import type {
  ExportStripPlan,
  ExportStripPreparers,
  RunFullResolutionJpegExportInput,
} from './full-res-export'
import {
  createExportStripPreparer,
  runFullResolutionJpegExport,
} from './full-res-export'
import {
  concatByteRows,
  makeCapability,
  makeJpegOutput,
  makePatternedProcessedWindow,
  neutralGraph,
} from './full-res-export-test-fixtures'
import type { JpegRowSink } from './jpeg/row-writer'

const WIDTH = 40
const HEIGHT = 400

function collectingWriter() {
  const rows: Uint8Array[] = []
  const rowCounts: number[] = []
  return {
    rows,
    rowCounts,
    writer: {
      writeRows: vi.fn(async (bytes: Uint8Array, rowCount: number) => {
        rows.push(new Uint8Array(bytes))
        rowCounts.push(rowCount)
      }),
      close: vi.fn(async () => ({
        ...makeJpegOutput([Uint8Array.of(0xFF, 0xD8, 0xFF, 0xD9)]),
        gainMap: { primaryByteLength: 4 },
      })),
      abort: vi.fn(async () => undefined),
    },
  }
}

function collectingGainMapSink() {
  const rows: Uint8Array[] = []
  const sink: JpegRowSink = {
    createSession: () => ({
      async writeRows(bytes) {
        rows.push(new Uint8Array(bytes))
      },
      close: async () =>
        makeJpegOutput([Uint8Array.of(0xFF, 0xD8, 0xFF, 0xD9)]),
      abort: () => undefined,
    }),
  }
  return { rows, sink }
}

const readWindow = async (
  request: Parameters<typeof makePatternedProcessedWindow>[0],
) => makePatternedProcessedWindow(request)

/**
 * Preparers as a worker thread runs them: each from a clone of the plan,
 * over a reader of its own, handing back a clone of every strip.
 */
function threadPreparers(
  count: number,
  failFirst?: (plan: ExportStripPlan) => boolean,
) {
  const plans: ExportStripPlan[] = []
  let inFlight = 0
  const inFlightPerPlan = new Map<ExportStripPlan, number>()
  const preparers: ExportStripPreparers = {
    count,
    create(plan, signal) {
      plans.push(plan)
      const prepare = createExportStripPreparer(
        structuredClone(plan),
        readWindow,
        signal,
      )
      return async (output, index) => {
        inFlight += 1
        inFlightPerPlan.set(
          plan,
          Math.max(inFlightPerPlan.get(plan) ?? 0, inFlight),
        )
        try {
          await new Promise((resolve) => setTimeout(resolve, 0))
          if (failFirst?.(plan)) throw new Error('RESOURCE_ALLOCATION_FAILED')
          return structuredClone(await prepare(structuredClone(output), index))
        } finally {
          inFlight -= 1
        }
      }
    },
  }
  return { preparers, plans, inFlightPerPlan }
}

async function runExport(
  graph: SupportedExportColorGraphDescriptor,
  strips:
    | { stripPreparers: ExportStripPreparers }
    | { readProcessedWindow: typeof readWindow; concurrency: number },
  options: Partial<RunFullResolutionJpegExportInput> = {},
) {
  const primary = collectingWriter()
  const gainMap = collectingGainMapSink()
  await runFullResolutionJpegExport({
    capability: makeCapability({
      width: WIDTH,
      height: HEIGHT,
      rawWidth: WIDTH,
      rawHeight: HEIGHT,
      visibleCrop: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
    }),
    graph,
    preferredRows: 64,
    writerFactory: () => primary.writer,
    ...options,
    ...(options.hdrGainMap ? { hdrGainMap: { sink: gainMap.sink } } : {}),
    ...strips,
  } as RunFullResolutionJpegExportInput)
  return {
    bytes: concatByteRows(primary.rows),
    rowCounts: primary.rowCounts,
    gainMap: concatByteRows(gainMap.rows),
  }
}

const inProcess = { readProcessedWindow: readWindow, concurrency: 1 }

describe('runFullResolutionJpegExport on strip preparers', () => {
  it('writes the bytes its own thread writes, preparing count strips at once', async () => {
    const graph = neutralGraph({ look: tableLook(), userExposureEv: 0.7 })
    const threads = threadPreparers(5)

    const expected = await runExport(graph, inProcess)
    const actual = await runExport(graph, { stripPreparers: threads.preparers })

    expect(actual.bytes).toEqual(expected.bytes)
    expect(actual.rowCounts).toEqual(expected.rowCounts)
    // Seven strips on five preparers, all five busy at once.
    expect(threads.plans).toHaveLength(5)
    expect(threads.inFlightPerPlan.get(threads.plans[0])).toBe(5)
    expect(threads.plans[0]).toMatchObject({
      source: { width: WIDTH, height: HEIGHT },
      geometry: null,
      gainMap: false,
      stripRows: 64,
    })
  })

  it('writes the same SDR and gain map rows under a geometry', async () => {
    const graph = neutralGraph({ userExposureEv: 1.5 })
    const options = {
      hdrGainMap: {},
      geometry: {
        matrix: [
          Math.cos(0.1),
          -Math.sin(0.1),
          0.05,
          Math.sin(0.1),
          Math.cos(0.1),
          0.02,
          0,
          0,
          1,
        ],
        constrainCrop: true,
      },
    }

    const expected = await runExport(graph, inProcess, options)
    const actual = await runExport(
      graph,
      { stripPreparers: threadPreparers(4).preparers },
      options,
    )

    expect(actual.gainMap.length).toBeGreaterThan(0)
    expect(actual.bytes).toEqual(expected.bytes)
    expect(actual.gainMap).toEqual(expected.gainMap)
  })

  it('retries a resource failure on one preparer with shorter strips', async () => {
    const graph = neutralGraph()
    const threads = threadPreparers(4, (plan) => plan.stripRows === 128)

    const expected = await runExport(graph, inProcess, { preferredRows: 64 })
    const actual = await runExport(
      graph,
      { stripPreparers: threads.preparers },
      { preferredRows: 128 },
    )

    expect(actual.bytes).toEqual(expected.bytes)
    const retried = threads.plans.filter((plan) => plan.stripRows === 64)
    expect(retried).toHaveLength(1)
    expect(threads.inFlightPerPlan.get(retried[0])).toBe(1)
  })
})
