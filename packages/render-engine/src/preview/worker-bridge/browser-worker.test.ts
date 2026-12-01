import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { resolvePreviewColorPlan } from '../preview-color-plan'
import { encodeReferenceFrame } from '../reference-frame'
import type { CpuPreviewRequest, CpuPreviewResponse } from './protocol'

const replies: CpuPreviewResponse[] = []
let send: (request: CpuPreviewRequest) => void

beforeAll(async () => {
  const scope: {
    postMessage: (response: CpuPreviewResponse) => void
    onmessage?: (event: { data: CpuPreviewRequest }) => void
  } = { postMessage: (response) => replies.push(response) }
  vi.stubGlobal('self', scope)
  await import('./browser-worker')
  send = (request) => scope.onmessage!({ data: request })
})

const exposure = { ev: 0, multiplier: 1, source: 'dng-baseline' } as const

async function frameBytes() {
  const data = new Uint16Array(4 * 3 * 3).map((_, index) => index * 1_500)
  return encodeReferenceFrame({
    width: 4,
    height: 3,
    data,
    raw_render_exposure: exposure,
    source: {
      fixture: 'raw-pixls-example-dng',
      filename: 'example.dng',
      sha256: 'a'.repeat(64),
      license: 'CC0',
      url: 'https://raw.pixls.us/example.dng',
      device: 'Example Camera',
    },
    decode: { stage: 'quick', max_output_pixels: 600_000 },
  })
}

describe('the preview worker', () => {
  it('decodes a reference frame into its source and renders it', async () => {
    replies.length = 0
    send({
      type: 'loadReferenceFrame',
      sourceId: 'frame',
      bytes: await frameBytes(),
    })
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(replies[0]).toMatchObject({
      type: 'referenceFrameLoaded',
      sourceId: 'frame',
      header: { width: 4, height: 3, raw_render_exposure: exposure },
    })

    send({
      type: 'render',
      sourceId: 'frame',
      requestId: 1,
      variant: 'neutral',
      graph: resolvePreviewColorPlan({
        intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity: 0 },
        look: null,
        rawRenderExposure: exposure,
        variant: 'neutral',
      }).graph,
    })
    expect(replies[1]).toMatchObject({
      type: 'rendered',
      sourceId: 'frame',
      width: 4,
      height: 3,
    })
  })

  it('refuses bytes that are not a reference frame and loads nothing', async () => {
    replies.length = 0
    send({
      type: 'loadReferenceFrame',
      sourceId: 'junk',
      bytes: new TextEncoder().encode('not a frame'),
    })
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(replies[0]).toEqual({
      type: 'error',
      sourceId: 'junk',
      reason: 'reference-frame-refused',
    })
    send({
      type: 'render',
      sourceId: 'junk',
      requestId: 2,
      variant: 'neutral',
      graph: { steps: [] } as never,
    })
    expect(replies[1]).toMatchObject({
      type: 'error',
      reason: 'invalid-source-buffer',
    })
  })

  it('drops a frame still decoding once a newer source arrives', async () => {
    replies.length = 0
    const bytes = await frameBytes()
    send({ type: 'loadReferenceFrame', sourceId: 'replaced', bytes })
    send({
      type: 'loadSource',
      sourceId: 'raw',
      width: 1,
      height: 1,
      data: new Uint16Array(3),
    })
    send({ type: 'loadReferenceFrame', sourceId: 'superseded', bytes })
    send({ type: 'loadReferenceFrame', sourceId: 'kept', bytes })
    await vi.waitFor(() =>
      expect(replies).toContainEqual(
        expect.objectContaining({ type: 'referenceFrameLoaded' }),
      ),
    )
    // Only the newest load answers, and the dropped ones hold no source.
    expect(replies).toEqual([
      expect.objectContaining({
        type: 'referenceFrameLoaded',
        sourceId: 'kept',
      }),
    ])
    for (const sourceId of ['replaced', 'superseded']) {
      send({
        type: 'render',
        sourceId,
        requestId: 3,
        variant: 'neutral',
        graph: { steps: [] } as never,
      })
      expect(replies.at(-1)).toMatchObject({
        type: 'error',
        sourceId,
        reason: 'invalid-source-buffer',
      })
    }
  })
})
