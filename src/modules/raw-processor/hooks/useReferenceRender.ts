import type { Look } from '@lumaforge/luma-color-runtime'
import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import type {
  CpuPreviewFrame,
  ReferenceFrameHeader,
} from '@lumaforge/render-engine/preview'
import {
  CpuPreviewClient,
  decodeReferenceFrame,
  resolvePreviewColorPlan,
} from '@lumaforge/render-engine/preview'
import { useEffect, useRef, useState } from 'react'

/** The bundled frame reference renders draw looks on (see `pnpm reference-frame:derive`). */
export const REFERENCE_FRAME_URL = new URL(
  '../assets/reference-frame.bin',
  import.meta.url,
).href

export type ReferenceRender =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'ready'
      readonly header: ReferenceFrameHeader
      /** The frame without the look: no edits, no look. */
      readonly neutral: CpuPreviewFrame
      /** The frame with the given look at the given strength; null without a look or until it draws. */
      readonly processed: CpuPreviewFrame | null
    }

interface LoadedReference {
  header: ReferenceFrameHeader
  client: CpuPreviewClient
}

/**
 * The reference render: the bundled reference frame drawn by the CPU
 * preview executor, without the look and with it. The look is drawn over the
 * neutral user intent at the given strength, since Adjust edits belong to a
 * photo. A frame of a replaced look never stands in for the current one;
 * an older strength of the same look may, until the newest render lands.
 */
export function useReferenceRender({
  look,
  intensity,
}: {
  look: Look | null
  intensity: number
}): ReferenceRender {
  const [loaded, setLoaded] = useState<LoadedReference | null>(null)
  const [failed, setFailed] = useState(false)
  const [neutral, setNeutral] = useState<CpuPreviewFrame | null>(null)
  const [processed, setProcessed] = useState<{
    look: Look
    frame: CpuPreviewFrame
  } | null>(null)
  // The look each outstanding processed render draws.
  const requestLooksRef = useRef(new WeakMap<object, Look>())

  // The frame loads once per mount; its worker ends with the mount.
  useEffect(() => {
    const abort = new AbortController()
    const client = new CpuPreviewClient()
    client.onError(() => setFailed(true))
    client.onFrame((frame, request) => {
      if (request.variant === 'neutral') {
        setNeutral(frame)
        return
      }
      const drawn = requestLooksRef.current.get(request)
      if (drawn) setProcessed({ look: drawn, frame })
    })

    void (async () => {
      const response = await fetch(REFERENCE_FRAME_URL, {
        signal: abort.signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const decoded = await decodeReferenceFrame(
        new Uint8Array(await response.arrayBuffer()),
      )
      if (abort.signal.aborted) return
      if (decoded.kind !== 'frame') throw new Error(decoded.message)
      const { header, data } = decoded.frame
      client.loadSource({
        sourceId: header.frame_sha256,
        width: header.width,
        height: header.height,
        data,
      })
      client.requestRender({
        variant: 'neutral',
        graph: resolvePreviewColorPlan({
          intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity: 0 },
          look: null,
          rawRenderExposure: header.raw_render_exposure,
          variant: 'neutral',
        }).graph,
      })
      setLoaded({ header, client })
    })().catch(() => {
      if (!abort.signal.aborted) setFailed(true)
    })

    return () => {
      abort.abort()
      client.dispose()
      requestLooksRef.current = new WeakMap()
      setLoaded(null)
      setFailed(false)
      setNeutral(null)
      setProcessed(null)
    }
  }, [])

  useEffect(() => {
    if (!loaded || !look) return
    let graph
    try {
      graph = resolvePreviewColorPlan({
        intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity },
        look,
        rawRenderExposure: loaded.header.raw_render_exposure,
      }).graph
    } catch {
      // A look the preview graph refuses draws nowhere; the frame stays
      // without it, as the photo's preview would.
      return
    }
    const request = { variant: 'processed' as const, graph }
    requestLooksRef.current.set(request, look)
    loaded.client.requestRender(request)
  }, [loaded, look, intensity])

  if (failed) return { status: 'unavailable' }
  if (!loaded || !neutral) return { status: 'loading' }
  return {
    status: 'ready',
    header: loaded.header,
    neutral,
    processed: look && processed?.look === look ? processed.frame : null,
  }
}
