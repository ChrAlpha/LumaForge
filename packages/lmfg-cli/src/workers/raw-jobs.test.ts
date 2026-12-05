import type {
  LumaRawProcessedWindow,
  LumaRawProcessedWindowRequest,
} from '@lumaforge/luma-raw-runtime'
import type { LumaRawNodeRuntime } from '@lumaforge/luma-raw-runtime/node'
import { describe, expect, it, vi } from 'vitest'

import type { JobOutcome } from './job-server'
import { createRawJobHost } from './raw-jobs'

const HALO = { left: 2, top: 2, right: 2, bottom: 2 }
const FRAME = { width: 8, height: 10 }

function strip(y: number, height: number, width = FRAME.width, x = 0) {
  return { outputRect: { x, y, width, height }, halo: HALO }
}

/**
 * A RAW runtime whose one session records every window read, fails the ones
 * `failing` names, and refuses overlapping reads.
 */
function fakeRuntime(
  failing: (request: LumaRawProcessedWindowRequest) => boolean = () => false,
) {
  const reads: LumaRawProcessedWindowRequest[] = []
  let inFlight = 0
  let overlapped = false
  const session = {
    sessionId: 'session-1',
    probe: {},
    timings: {},
    probeExportCapability: vi.fn(async () => ({ ...FRAME, reasons: [] })),
    readProcessedWindow: vi.fn(
      async (request: LumaRawProcessedWindowRequest) => {
        reads.push(request)
        inFlight += 1
        if (inFlight > 1) overlapped = true
        await Promise.resolve()
        inFlight -= 1
        if (failing(request)) throw new Error('RAW_WINDOW_READ_FAILED')
        return {
          rect: request.outputRect,
          data: new Uint16Array([request.outputRect.y, reads.length]),
        } as unknown as LumaRawProcessedWindow
      },
    ),
    dispose: vi.fn(),
  }
  const runtime = {
    init: async () => ({}),
    openSession: async () => session,
    dispose: () => undefined,
  } as unknown as LumaRawNodeRuntime
  return { runtime, session, reads, overlapped: () => overlapped }
}

/** Runs jobs one at a time, finishing each one's work after its reply, as the worker thread does. */
function hostFor(runtime: LumaRawNodeRuntime) {
  const run = createRawJobHost(async () => runtime)
  let chain: Promise<unknown> = Promise.resolve()
  const job = (
    input: Parameters<typeof run>[0],
  ): Promise<JobOutcome['result']> => {
    const outcome = chain.then(() => run(input))
    chain = outcome.then(
      (done) => done.after?.(),
      () => undefined,
    )
    return outcome.then((done) => done.result)
  }
  return {
    open: () =>
      job({
        kind: 'raw.open',
        memoryProfile: 'desktop',
        data: new Uint8Array(0),
        options: {},
      }),
    probe: () =>
      job({
        kind: 'raw.call',
        sessionId: 'session-1',
        method: 'probeExportCapability',
        args: [],
      }),
    read: (request: LumaRawProcessedWindowRequest) =>
      job({
        kind: 'raw.call',
        sessionId: 'session-1',
        method: 'readProcessedWindow',
        args: [request],
      }) as Promise<LumaRawProcessedWindow>,
    close: () => job({ kind: 'raw.close', sessionId: 'session-1' }),
    settled: () => chain,
  }
}

describe('createRawJobHost read-ahead', () => {
  it('reads each strip of a top-to-bottom scan once, ahead of its request', async () => {
    const fake = fakeRuntime()
    const host = hostFor(fake.runtime)
    await host.open()
    await host.probe()

    // Strips of four rows leave a final strip of two.
    const requests = [strip(0, 4), strip(4, 4), strip(8, 2)]
    for (const request of requests) {
      const window = await host.read(request)
      expect(window.rect).toEqual(request.outputRect)
    }
    await host.settled()

    expect(fake.reads).toEqual(requests)
    expect(fake.overlapped()).toBe(false)
  })

  it('reads a request the read-ahead did not predict directly', async () => {
    const fake = fakeRuntime()
    const host = hostFor(fake.runtime)
    await host.open()
    await host.probe()

    await host.read(strip(0, 4))
    // The strip below at another height, then at the predicted rect with
    // another halo: neither is the window read ahead.
    const shorter = strip(4, 3)
    const otherHalo = { ...strip(0, 4), halo: { ...HALO, bottom: 0 } }
    expect((await host.read(shorter)).rect).toEqual(shorter.outputRect)
    await host.read(strip(0, 4))
    expect((await host.read(otherHalo)).rect).toEqual(otherHalo.outputRect)
    await host.settled()

    expect(fake.reads).toEqual([
      strip(0, 4),
      strip(4, 4),
      shorter,
      strip(0, 4),
      strip(4, 4),
      otherHalo,
      // A full-width request at the top starts a scan of its own.
      { ...strip(4, 4), halo: otherHalo.halo },
    ])
    expect(fake.overlapped()).toBe(false)
  })

  it('reads nothing ahead of a tile or before the capability is probed', async () => {
    const fake = fakeRuntime()
    const host = hostFor(fake.runtime)
    await host.open()

    await host.read(strip(0, 4))
    await host.probe()
    await host.read(strip(0, 4, 4))
    await host.read(strip(0, 4, 4, 4))
    await host.settled()

    expect(fake.reads).toEqual([strip(0, 4), strip(0, 4, 4), strip(0, 4, 4, 4)])
  })

  it('fails the request a failed read-ahead was for, and no other', async () => {
    const fake = fakeRuntime(
      (request) => request.outputRect.y === 4 && fake.reads.length === 2,
    )
    const host = hostFor(fake.runtime)
    await host.open()
    await host.probe()

    await host.read(strip(0, 4))
    await expect(host.read(strip(4, 4))).rejects.toThrow(
      'RAW_WINDOW_READ_FAILED',
    )
    // The same window read again is a fresh read.
    const again = await host.read(strip(4, 4))
    await host.settled()

    expect(again.rect).toEqual(strip(4, 4).outputRect)
    // A strip read directly away from the top starts no scan.
    expect(fake.reads).toEqual([strip(0, 4), strip(4, 4), strip(4, 4)])
  })

  it('closes the session once its read-ahead is done', async () => {
    const fake = fakeRuntime()
    const host = hostFor(fake.runtime)
    await host.open()
    await host.probe()

    await host.read(strip(0, 4))
    await host.close()
    await host.settled()

    expect(fake.session.dispose).toHaveBeenCalledTimes(1)
    expect(fake.reads).toEqual([strip(0, 4), strip(4, 4)])
    await expect(host.read(strip(4, 4))).rejects.toThrow('is not open')
  })
})

describe('createRawJobHost strip windows', () => {
  it('reads a window for an export strip on an unprobed session, with nothing ahead', async () => {
    const fake = fakeRuntime()
    const run = createRawJobHost(async () => fake.runtime)
    await run({
      kind: 'raw.open',
      memoryProfile: 'desktop',
      data: new Uint8Array(0),
      options: {},
    })

    const outcome = await run({
      kind: 'raw.window',
      sessionId: 'session-1',
      request: strip(0, 4),
      strip: 0,
    })
    const window = outcome.result as LumaRawProcessedWindow

    expect(window.rect).toEqual(strip(0, 4).outputRect)
    // The pixels go to the thread that asked, not a copy of them.
    expect(outcome.transfer).toEqual([window.data.buffer])
    expect(outcome.after).toBeUndefined()
    expect(fake.reads).toEqual([strip(0, 4)])
  })
})
