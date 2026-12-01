import type { Look } from '@lumaforge/luma-color-runtime'
import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import type {
  CpuPreviewFrame,
  CpuPreviewVariant,
} from '@lumaforge/render-engine/preview'
import {
  encodeReferenceFrame,
  resolvePreviewColorPlan,
} from '@lumaforge/render-engine/preview'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { testActiveLook } from '../test-support/builders'
import { REFERENCE_FRAME_URL, useReferenceRender } from './useReferenceRender'

type RenderRequest = { variant: CpuPreviewVariant; graph: unknown }

const clients = vi.hoisted(
  () =>
    [] as Array<{
      loadReferenceFrame: ReturnType<typeof vi.fn>
      requestRender: ReturnType<typeof vi.fn>
      dispose: ReturnType<typeof vi.fn>
      answer: (request: RenderRequest) => void
      fail: () => void
    }>,
)

vi.mock('@lumaforge/render-engine/preview', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@lumaforge/render-engine/preview')>()
  class FakeCpuPreviewClient {
    private frameHandler: (
      frame: CpuPreviewFrame,
      request: RenderRequest,
    ) => void = () => {}
    private errorHandler: () => void = () => {}
    /** The worker decodes the frame as the real one does, off this thread. */
    loadReferenceFrame = vi.fn(async (bytes: Uint8Array) => {
      const decoded = await actual.decodeReferenceFrame(bytes)
      if (decoded.kind !== 'frame') throw new Error('reference-frame-refused')
      return decoded.frame.header
    })
    requestRender = vi.fn()
    dispose = vi.fn()
    constructor() {
      clients.push(this)
    }
    onFrame(handler: typeof this.frameHandler) {
      this.frameHandler = handler
    }
    onError(handler: () => void) {
      this.errorHandler = handler
    }
    /** The worker answers `request` with a frame named for it. */
    answer(request: RenderRequest) {
      this.frameHandler(
        {
          requestId: 0,
          sourceId: 'reference',
          rgba: new Uint8ClampedArray(4),
          width: 1,
          height: 1,
        },
        request,
      )
    }
    fail() {
      this.errorHandler()
    }
  }
  return { ...actual, CpuPreviewClient: FakeCpuPreviewClient }
})

const source = {
  fixture: 'raw-pixls-example-dng',
  filename: 'example.dng',
  sha256: 'b'.repeat(64),
  license: 'CC0',
  url: 'https://raw.pixls.us/example.dng',
  device: 'Example Camera',
}

async function referenceFrameBytes() {
  return encodeReferenceFrame({
    width: 2,
    height: 1,
    data: new Uint16Array([1000, 2000, 3000, 4000, 5000, 6000]),
    raw_render_exposure: EXPOSURE,
    source,
    decode: { stage: 'quick', max_output_pixels: 600_000 },
  })
}

const EXPOSURE = {
  ev: 0.5,
  multiplier: Math.SQRT2,
  source: 'dng-baseline',
} as const

/** The graph the reference render should draw `look` with. */
function referenceGraph(look: Look, intensity: number) {
  return resolvePreviewColorPlan({
    intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity },
    look,
    rawRenderExposure: EXPOSURE,
  }).graph
}

function lookOf(title: string): Look {
  const active = testActiveLook({ title })
  if (active.state.kind !== 'look') throw new Error('expected a look')
  return active.state.look
}

const fetchMock = vi.fn<typeof fetch>()

beforeEach(async () => {
  const bytes = await referenceFrameBytes()
  fetchMock.mockImplementation(async () => new Response(bytes as BlobPart))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  clients.length = 0
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

/** The newest client: the one the mounted hook holds. */
function client() {
  return clients.at(-1)!
}

/** The renders requested of the newest client, in order. */
function requests(): RenderRequest[] {
  return client().requestRender.mock.calls.map(([request]) => request)
}

async function ready(props: { look: Look | null; intensity: number }) {
  const hook = renderHook((current) => useReferenceRender(current), {
    initialProps: { ...props, enabled: true },
  })
  await waitFor(() => expect(requests()[0]?.variant).toBe('neutral'))
  act(() => client().answer(requests()[0]))
  await waitFor(() => expect(hook.result.current?.status).toBe('ready'))
  return hook
}

describe('useReferenceRender', () => {
  it('loads the bundled frame once and draws it without the look', async () => {
    const { result } = await ready({ look: null, intensity: 0.7 })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toBe(REFERENCE_FRAME_URL)
    expect(clients).toHaveLength(1)
    // The worker gets the encoded frame; this thread decodes nothing.
    const [loaded] = client().loadReferenceFrame.mock.calls[0]
    expect(loaded).toEqual(await referenceFrameBytes())
    expect(requests()[0].variant).toBe('neutral')
    expect(result.current).toMatchObject({
      status: 'ready',
      header: { source, width: 2, height: 1 },
      processed: null,
    })
  })

  it('draws the look at the strength given, with the frame exposure and no edits', async () => {
    const look = lookOf('Warm')
    const { result } = await ready({ look, intensity: 0.4 })

    const processed = requests()[1]
    expect(processed.variant).toBe('processed')
    expect(processed.graph).toEqual(referenceGraph(look, 0.4))
    act(() => client().answer(processed))
    expect(
      result.current?.status === 'ready' && result.current.processed,
    ).not.toBeNull()
  })

  it('asks for a new render as the strength moves and shows the latest frame of the same look', async () => {
    const look = lookOf('Warm')
    const { result, rerender } = await ready({ look, intensity: 0.4 })
    rerender({ look, intensity: 0.9, enabled: true })

    const [, older, newer] = requests()
    expect(newer.graph).toEqual(referenceGraph(look, 0.9))
    act(() => client().answer(older))
    expect(
      result.current?.status === 'ready' && result.current.processed,
    ).not.toBeNull()
    act(() => client().answer(newer))
    expect(
      result.current?.status === 'ready' && result.current.processed,
    ).not.toBeNull()
  })

  it('never shows a frame of a replaced look', async () => {
    const warm = lookOf('Warm')
    const cool = lookOf('Cool')
    const { result, rerender } = await ready({ look: warm, intensity: 0.7 })
    rerender({ look: cool, intensity: 0.7, enabled: true })

    const [, warmRender, coolRender] = requests()
    act(() => client().answer(warmRender))
    expect(result.current).toMatchObject({ status: 'ready', processed: null })
    act(() => client().answer(coolRender))
    expect(
      result.current?.status === 'ready' && result.current.processed,
    ).not.toBeNull()
  })

  it('draws no look while none is confirmed, and drops it when the look goes', async () => {
    const look = lookOf('Warm')
    const { result, rerender } = await ready({ look: null, intensity: 0.7 })
    expect(requests()).toHaveLength(1)

    rerender({ look, intensity: 0.7, enabled: true })
    act(() => client().answer(requests()[1]))
    rerender({ look: null, intensity: 0.7, enabled: true })
    expect(result.current).toMatchObject({ status: 'ready', processed: null })
    expect(requests()).toHaveLength(2)
  })

  it('is unavailable when the frame does not load, decode, or render', async () => {
    fetchMock.mockImplementationOnce(
      async () => new Response(null, { status: 404 }),
    )
    const missing = renderHook(() =>
      useReferenceRender({ look: null, intensity: 0.7, enabled: true }),
    )
    await waitFor(() =>
      expect(missing.result.current?.status).toBe('unavailable'),
    )
    missing.unmount()

    fetchMock.mockImplementationOnce(
      async () => new Response(new Uint8Array(8)),
    )
    const garbled = renderHook(() =>
      useReferenceRender({ look: null, intensity: 0.7, enabled: true }),
    )
    await waitFor(() =>
      expect(garbled.result.current?.status).toBe('unavailable'),
    )
    garbled.unmount()

    clients.length = 0
    const broken = renderHook(() =>
      useReferenceRender({ look: null, intensity: 0.7, enabled: true }),
    )
    await waitFor(() => expect(clients[0]?.requestRender).toHaveBeenCalled())
    act(() => client().fail())
    expect(broken.result.current?.status).toBe('unavailable')
  })

  it('ends its worker and its download with the mount', async () => {
    let signal: AbortSignal | undefined
    fetchMock.mockImplementationOnce(async (_url, init) => {
      signal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    })
    const pending = renderHook(() =>
      useReferenceRender({ look: null, intensity: 0.7, enabled: true }),
    )
    await waitFor(() => expect(signal).toBeDefined())
    pending.unmount()
    expect(signal!.aborted).toBe(true)
    expect(client().dispose).toHaveBeenCalledOnce()
    expect(client().loadReferenceFrame).not.toHaveBeenCalled()

    const { unmount } = await ready({ look: null, intensity: 0.7 })
    unmount()
    expect(clients.at(-1)!.dispose).toHaveBeenCalledOnce()
  })

  it('holds no frame and no worker while disabled, and ends them when a photo opens', async () => {
    const hook = renderHook((current) => useReferenceRender(current), {
      initialProps: {
        look: null as Look | null,
        intensity: 0.7,
        enabled: false,
      },
    })
    expect(hook.result.current).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(clients).toHaveLength(0)

    hook.rerender({ look: null, intensity: 0.7, enabled: true })
    await waitFor(() => expect(requests()[0]?.variant).toBe('neutral'))
    hook.rerender({ look: null, intensity: 0.7, enabled: false })
    expect(hook.result.current).toBeNull()
    expect(client().dispose).toHaveBeenCalledOnce()
  })
})
