import type { CpuPreviewFrame } from '@lumaforge/render-engine/preview'
import { useEffect, useRef } from 'react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'
import type { PreviewViewMode } from '~/lib/preview/preview-view'

import { useRawToolIntensity } from '../hooks/useRawToolState'
import { useReferenceRender } from '../hooks/useReferenceRender'
import {
  useActiveLookValue,
  useConfirmedLookValue,
} from '../state/workflow.atoms'
import { CompareLabels } from './CompareLabels'
import { CompareSplitHandle } from './CompareSplitHandle'

/** One rendered frame, drawn at its pixel size and scaled by the track. */
function FrameCanvas({
  frame,
  label,
  className,
}: {
  frame: CpuPreviewFrame
  label: string
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = frame.width
    canvas.height = frame.height
    const context = canvas.getContext('2d')
    if (!context) return
    const pixels = context.createImageData(frame.width, frame.height)
    pixels.data.set(frame.rgba)
    context.putImageData(pixels, 0, 0)
  }, [frame])
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      className={clsxm('absolute inset-0 size-full', className)}
    />
  )
}

/**
 * The stage before a RAW opens: the bundled reference frame with the active
 * look, split against the frame without it. A look waiting for its contract
 * or refused under one draws nothing over the frame, as over a photo.
 */
export function ReferenceRenderStage({
  viewMode,
  split,
  onSplitChange,
  onSplitReset,
  disabled,
}: {
  viewMode: PreviewViewMode
  split: number
  onSplitChange: (split: number) => void
  onSplitReset?: () => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const look = useConfirmedLookValue()
  const title = useActiveLookValue()?.title ?? ''
  const intensity = useRawToolIntensity()
  const render = useReferenceRender({ look, intensity })

  if (render.status === 'unavailable') {
    return (
      <p
        data-raw-reference-render="unavailable"
        className="absolute left-1/2 top-[clamp(18px,4vw,36px)] z-[6] -translate-x-1/2 text-xs text-[var(--color-on-stage-soft)]"
      >
        {t('raw.reference.unavailable')}
      </p>
    )
  }
  if (render.status === 'loading') return null

  const { header, neutral, processed } = render
  const withLook = processed !== null && viewMode !== 'original'
  const compare = withLook && viewMode === 'compare'
  const lookLabel = t('raw.reference.withLook', { name: title })

  return (
    <>
      <div className="raw-reference-stage">
        <div
          data-raw-compare-track="image"
          data-raw-reference-render={
            compare ? 'compare' : withLook ? 'look' : 'frame'
          }
          className="raw-reference-track"
          style={
            {
              '--raw-reference-aspect': header.width / header.height,
              '--raw-compare-split-committed': `${split * 100}%`,
            } as React.CSSProperties
          }
        >
          {(!withLook || compare) && (
            <FrameCanvas frame={neutral} label={t('raw.reference.alt')} />
          )}
          {withLook && (
            <FrameCanvas
              frame={processed}
              label={lookLabel}
              className={compare ? 'raw-reference-processed' : undefined}
            />
          )}
          <span
            data-raw-reference-caption
            className="pointer-events-none absolute left-3 top-3 z-[2] max-w-[calc(100%-24px)] truncate rounded-full border border-[var(--color-stage-hairline)] bg-[var(--color-stage-panel)] px-2.5 py-1 text-[0.69rem] leading-tight text-[var(--color-on-stage-soft)]"
          >
            {t('raw.reference.caption', {
              device: header.source.device,
              host: new URL(header.source.url).host,
            })}
          </span>
        </div>
      </div>
      {compare && (
        <>
          <CompareLabels left={t('raw.reference.withoutLook')} right={title} />
          <CompareSplitHandle
            value={split}
            onChange={onSplitChange}
            onReset={onSplitReset}
            disabled={disabled}
            label={t('raw.reference.sliderAria', { name: title })}
          />
        </>
      )}
    </>
  )
}
