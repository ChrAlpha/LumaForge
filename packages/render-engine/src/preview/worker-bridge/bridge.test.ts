import { describe, expect, it, vi } from 'vitest'

import type { CpuPreviewWorkerLike } from './bridge'
import { CpuPreviewClient } from './bridge'
import type { CpuPreviewRequest, CpuPreviewResponse } from './protocol'

function fakeWorker() {
  const posted: CpuPreviewRequest[] = []
  let onmessage: ((e: { data: CpuPreviewResponse }) => void) | null = null
  const worker: CpuPreviewWorkerLike = {
    postMessage: (msg: CpuPreviewRequest) => {
      posted.push(msg)
    },
    set onmessage(fn) {
      onmessage = fn
    },
    get onmessage() {
      return onmessage
    },
    set onerror(_fn) {},
    get onerror() {
      return null
    },
    terminate: vi.fn(),
  }
  const respond = (r: CpuPreviewResponse) => onmessage?.({ data: r })
  return { worker, posted, respond }
}

const graph = { steps: [] } as never

describe('cpuPreviewClient', () => {
  it('sends the source exactly once, then renders carry no source data', () => {
    const { worker, posted } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    const data = new Uint16Array(2 * 2 * 3)
    client.loadSource({ sourceId: 's1', width: 2, height: 2, data })
    client.requestRender({ variant: 'processed', graph })
    const loads = posted.filter((m) => m.type === 'loadSource')
    const renders = posted.filter((m) => m.type === 'render')
    expect(loads).toHaveLength(1)
    expect(renders).toHaveLength(1)
    expect('data' in renders[0]).toBe(false)
  })

  it('asks the worker for an HDR preview view only when the render names one', () => {
    const { worker, posted } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    client.loadSource({
      sourceId: 's1',
      width: 1,
      height: 1,
      data: new Uint16Array(3),
    })
    client.requestRender({ variant: 'processed', graph, hdrView: 'stop-down' })
    const [render] = posted.filter((m) => m.type === 'render')
    expect(render).toMatchObject({ hdrView: 'stop-down' })
  })

  it('keeps at most one in-flight render + one pending-latest', () => {
    const { worker, posted, respond } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    client.loadSource({
      sourceId: 's1',
      width: 2,
      height: 2,
      data: new Uint16Array(12),
    })

    for (let i = 0; i < 5; i += 1)
      client.requestRender({ variant: 'processed', graph })
    expect(posted.filter((m) => m.type === 'render')).toHaveLength(1)

    const firstRender = posted.find((m) => m.type === 'render') as Extract<
      CpuPreviewRequest,
      { type: 'render' }
    >
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: firstRender.requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })
    expect(posted.filter((m) => m.type === 'render')).toHaveLength(2)
  })

  it('commits only the latest frame and ignores stale responses', () => {
    const { worker, posted, respond } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    const frames: number[] = []
    client.onFrame((f) => frames.push(f.requestId))
    client.loadSource({
      sourceId: 's1',
      width: 2,
      height: 2,
      data: new Uint16Array(12),
    })
    client.requestRender({ variant: 'processed', graph })
    client.requestRender({ variant: 'processed', graph })

    const renders = posted.filter((m) => m.type === 'render') as Array<
      Extract<CpuPreviewRequest, { type: 'render' }>
    >
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: renders[0].requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })
    const renders2 = posted.filter((m) => m.type === 'render') as Array<
      Extract<CpuPreviewRequest, { type: 'render' }>
    >
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: renders2[1].requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: renders[0].requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })
    expect(frames).toEqual([renders[0].requestId, renders2[1].requestId])
  })

  it('hands each frame the render request it answers', () => {
    const { worker, posted, respond } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    const answered: unknown[] = []
    client.onFrame((_frame, request) => answered.push(request))
    client.loadSource({
      sourceId: 's1',
      width: 2,
      height: 2,
      data: new Uint16Array(12),
    })

    const first = { variant: 'processed' as const, graph }
    const replaced = { variant: 'processed' as const, graph }
    const latest = { variant: 'neutral' as const, graph }
    client.requestRender(first)
    client.requestRender(replaced)
    client.requestRender(latest)

    const renderAt = (index: number) =>
      (
        posted.filter((m) => m.type === 'render') as Array<
          Extract<CpuPreviewRequest, { type: 'render' }>
        >
      )[index]
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: renderAt(0).requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })
    expect(renderAt(1).variant).toBe('neutral')
    respond({
      type: 'rendered',
      sourceId: 's1',
      requestId: renderAt(1).requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })

    expect(answered).toHaveLength(2)
    expect(answered[0]).toBe(first)
    expect(answered[1]).toBe(latest)
  })

  it('reports a render requested with no loaded source instead of dropping it', () => {
    const { worker, posted } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    const onError = vi.fn()
    client.onError(onError)

    client.requestRender({ variant: 'processed', graph })

    // Callers arm in-flight state before requesting; a silent drop would
    // leave that state wedged forever.
    expect(posted.filter((m) => m.type === 'render')).toHaveLength(0)
    expect(onError).toHaveBeenCalledWith('render-failed')
  })

  it('reports worker construction failure without throwing to the caller', () => {
    const client = new CpuPreviewClient(() => {
      throw new Error('boom')
    })
    const errors: string[] = []
    client.onError((reason) => errors.push(reason))

    expect(() =>
      client.loadSource({
        sourceId: 's1',
        width: 2,
        height: 2,
        data: new Uint16Array(12),
      }),
    ).not.toThrow()
    expect(errors).toEqual(['worker-construction-failed'])
  })

  it('reports source transfer failure without throwing to the caller', () => {
    const { worker } = fakeWorker()
    worker.postMessage = () => {
      throw new Error('DataCloneError')
    }
    const client = new CpuPreviewClient(() => worker)
    const errors: string[] = []
    client.onError((reason) => errors.push(reason))

    expect(() =>
      client.loadSource({
        sourceId: 's1',
        width: 2,
        height: 2,
        data: new Uint16Array(12),
      }),
    ).not.toThrow()
    expect(errors).toEqual(['source-transfer-failed'])
  })

  it('ignores stale source errors without clearing the current in-flight render', () => {
    const { worker, posted, respond } = fakeWorker()
    const client = new CpuPreviewClient(() => worker)
    const frames: number[] = []
    const errors: string[] = []
    client.onFrame((f) => frames.push(f.requestId))
    client.onError((reason) => errors.push(reason))

    client.loadSource({
      sourceId: 's1',
      width: 2,
      height: 2,
      data: new Uint16Array(12),
    })
    client.requestRender({ variant: 'processed', graph })
    const staleRender = posted.find((m) => m.type === 'render') as Extract<
      CpuPreviewRequest,
      { type: 'render' }
    >

    client.loadSource({
      sourceId: 's2',
      width: 2,
      height: 2,
      data: new Uint16Array(12),
    })
    client.requestRender({ variant: 'processed', graph })
    const currentRender = posted
      .filter((m) => m.type === 'render')
      .at(-1) as Extract<CpuPreviewRequest, { type: 'render' }>

    respond({
      type: 'error',
      sourceId: 's1',
      requestId: staleRender.requestId,
      reason: 'render-failed',
    })
    respond({
      type: 'rendered',
      sourceId: 's2',
      requestId: currentRender.requestId,
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    })

    expect(errors).toEqual([])
    expect(frames).toEqual([currentRender.requestId])
  })

  describe('the reference frame', () => {
    const header = {
      width: 2,
      height: 1,
      frame_sha256: 'f'.repeat(64),
    } as never

    it('hands the worker the encoded frame and renders the source it loads', async () => {
      const { worker, posted, respond } = fakeWorker()
      const client = new CpuPreviewClient(() => worker)
      const bytes = new Uint8Array([1, 2, 3])
      const loading = client.loadReferenceFrame(bytes)
      const [load] = posted
      expect(load).toMatchObject({ type: 'loadReferenceFrame' })
      if (load.type !== 'loadReferenceFrame') throw new Error(load.type)
      // A copy goes to the worker; the caller keeps its bytes.
      expect(load.bytes).toEqual(bytes)
      expect(load.bytes).not.toBe(bytes)

      // Nothing renders before the worker has loaded the frame.
      const onError = vi.fn()
      client.onError(onError)
      client.requestRender({ variant: 'neutral', graph })
      expect(onError).toHaveBeenCalledWith('render-failed')

      respond({ type: 'referenceFrameLoaded', sourceId: load.sourceId, header })
      await expect(loading).resolves.toBe(header)
      client.requestRender({ variant: 'neutral', graph })
      expect(posted.at(-1)).toMatchObject({
        type: 'render',
        sourceId: load.sourceId,
      })
    })

    it('rejects a frame the worker refuses, and a load a newer one replaced', async () => {
      const { worker, posted, respond } = fakeWorker()
      const client = new CpuPreviewClient(() => worker)
      const first = client.loadReferenceFrame(new Uint8Array([1]))
      const second = client.loadReferenceFrame(new Uint8Array([2]))
      await expect(first).rejects.toThrow('superseded')
      const [older, newer] = posted.filter(
        (message) => message.type === 'loadReferenceFrame',
      )
      // The replaced load's late answer loads nothing.
      respond({
        type: 'referenceFrameLoaded',
        sourceId: older.sourceId,
        header,
      })
      respond({
        type: 'error',
        sourceId: newer.sourceId,
        reason: 'reference-frame-refused',
      })
      await expect(second).rejects.toThrow('reference-frame-refused')
      const onError = vi.fn()
      client.onError(onError)
      client.requestRender({ variant: 'neutral', graph })
      expect(onError).toHaveBeenCalledWith('render-failed')
    })

    it('lets a source loaded meanwhile replace a frame still decoding', async () => {
      const { worker, posted, respond } = fakeWorker()
      const client = new CpuPreviewClient(() => worker)
      const loading = client.loadReferenceFrame(new Uint8Array([1]))
      const [load] = posted
      client.loadSource({
        sourceId: 'raw',
        width: 1,
        height: 1,
        data: new Uint16Array(3),
      })
      await expect(loading).rejects.toThrow('superseded')
      // The frame's late answer does not take the source back, and the
      // worker lets the frame go.
      respond({ type: 'referenceFrameLoaded', sourceId: load.sourceId, header })
      expect(posted.at(-1)).toEqual({
        type: 'disposeSource',
        sourceId: load.sourceId,
      })
      client.requestRender({ variant: 'neutral', graph })
      expect(posted.at(-1)).toMatchObject({ type: 'render', sourceId: 'raw' })
    })

    it('rejects a load still running when the client is disposed', async () => {
      const { worker } = fakeWorker()
      const client = new CpuPreviewClient(() => worker)
      const loading = client.loadReferenceFrame(new Uint8Array([1]))
      client.dispose()
      await expect(loading).rejects.toThrow('disposed')
    })
  })
})
