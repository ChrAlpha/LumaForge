import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getDefaultStore } from 'jotai'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import { viewportWidthAtom } from '~/atoms/viewport'
import type { DecodedPreviewFrame } from '~/lib/preview/preview-frame'

import type { ComparePreviewStageProps } from './ComparePreviewStage'
import { ComparePreviewStage } from './ComparePreviewStage'
import type { PreviewCanvasProps } from './PreviewCanvas'

const stageProps = vi.hoisted(() => ({
  canvas: [] as Array<Record<string, unknown>>,
  splitHandle: [] as Array<Record<string, unknown>>,
  reference: [] as Array<Record<string, unknown>>,
}))

vi.mock('./PreviewCanvas', () => ({
  PreviewCanvas: (props: Record<string, unknown>) => {
    stageProps.canvas.push(props)
    return <div data-testid="gpu-preview-canvas" />
  },
}))
vi.mock('./ReferenceRenderStage', () => ({
  ReferenceRenderStage: (props: Record<string, unknown>) => {
    stageProps.reference.push(props)
    return <div data-testid="reference-render" />
  },
}))
vi.mock('./CompareSplitHandle', () => ({
  CompareSplitHandle: (props: Record<string, unknown>) => {
    stageProps.splitHandle.push(props)
    return <div data-testid="split-handle" />
  },
}))

const acceptedFrame: DecodedPreviewFrame = {
  sessionId: 'session-1',
  frameId: 'decoded-frame-1',
  stage: 'quick',
  width: 400,
  height: 300,
  exposure: {
    kind: 'unpinned',
    value: { ev: 0, multiplier: 1, source: 'identity' },
  },
  quickPredecessorFrameId: null,
}

function stage(
  overrides: Partial<ComponentProps<typeof ComparePreviewStage>> = {},
) {
  return (
    <ComparePreviewStage
      hasImage
      hasSource
      imageRef={{ current: null }}
      decodedFrame={null}
      color={{
        intensity: 0.7,
        ...NEUTRAL_USER_COLOR_INTENT,
      }}
      viewMode="compare"
      lutData={null}
      displaySource="quick"
      split={0.4}
      isProcessing={false}
      phase="processing"
      progress={0}
      onRawDrop={vi.fn()}
      onSplitChange={vi.fn()}
      {...overrides}
    />
  )
}

describe('comparePreviewStage', () => {
  afterEach(() => {
    cleanup()
    stageProps.canvas.length = 0
    stageProps.splitHandle.length = 0
    stageProps.reference.length = 0
    getDefaultStore().set(viewportWidthAtom, 1280)
  })

  it('requires every composition to name the accepted frame, null included', () => {
    expectTypeOf<
      Pick<ComparePreviewStageProps, 'decodedFrame'>
    >().toEqualTypeOf<{ decodedFrame: DecodedPreviewFrame | null }>()
    expectTypeOf<Pick<PreviewCanvasProps, 'decodedFrame'>>().toEqualTypeOf<{
      decodedFrame: DecodedPreviewFrame | null
    }>()
  })

  it('hands the canvas the descriptor it received, not a copy', () => {
    render(stage({ decodedFrame: acceptedFrame }))

    expect(stageProps.canvas.at(-1)!.decodedFrame).toBe(acceptedFrame)
  })

  it('follows a newly accepted frame on rerender', () => {
    const { rerender } = render(stage({ decodedFrame: acceptedFrame }))
    const successor: DecodedPreviewFrame = {
      ...acceptedFrame,
      frameId: 'decoded-frame-2',
      stage: 'bounded-hq',
      quickPredecessorFrameId: acceptedFrame.frameId,
    }

    rerender(stage({ decodedFrame: successor }))

    expect(stageProps.canvas.at(-1)!.decodedFrame).toBe(successor)
  })

  it('hands the canvas no descriptor while none is accepted', () => {
    render(stage({ displaySource: 'embedded', decodedFrame: null }))
    expect(stageProps.canvas.at(-1)!.decodedFrame).toBeNull()
  })

  it('draws the reference render with the view and split before a source loads', () => {
    const onSplitChange = vi.fn()
    const onSplitReset = vi.fn()
    const { container } = render(
      stage({
        hasImage: false,
        hasSource: false,
        decodedFrame: null,
        viewMode: 'original',
        onSplitChange,
        onSplitReset,
      }),
    )

    expect(stageProps.canvas).toHaveLength(0)
    // The reference render draws its own compare; the RAW split is not shown.
    expect(stageProps.splitHandle).toHaveLength(0)
    expect(container.querySelector('[data-raw-upload-dock]')).not.toBeNull()
    expect(stageProps.reference.at(-1)).toEqual({
      viewMode: 'original',
      splitShown: true,
      split: 0.4,
      onSplitChange,
      onSplitReset,
      disabled: false,
    })
  })

  it('draws the reference render on the phone too, with no drop target over it', () => {
    getDefaultStore().set(viewportWidthAtom, 390)
    const { container } = render(
      stage({
        hasImage: false,
        hasSource: false,
        decodedFrame: null,
        splitEnabled: false,
      }),
    )

    expect(stageProps.reference.at(-1)).toMatchObject({ splitShown: false })
    expect(stageProps.splitHandle).toHaveLength(0)
    // The phone opens a RAW from its topbar.
    expect(container.querySelector('[data-raw-upload-dock]')).toBeNull()
  })

  it('ends the reference render once a RAW is opened or replaced, before its preview arrives', () => {
    render(
      stage({
        hasImage: false,
        hasSource: true,
        isProcessing: true,
        decodedFrame: null,
      }),
    )

    expect(stageProps.reference).toHaveLength(0)
    expect(stageProps.splitHandle).toHaveLength(0)
    expect(stageProps.canvas).toHaveLength(0)
  })

  it('draws the reference render again after a load that failed before any preview', () => {
    render(
      stage({
        hasImage: false,
        hasSource: true,
        isProcessing: false,
        decodedFrame: null,
      }),
    )

    expect(stageProps.reference).toHaveLength(1)
    expect(stageProps.canvas).toHaveLength(0)
  })

  it('mounts no canvas and no split handle once export released the preview', () => {
    const { container } = render(
      stage({ previewSuspended: true, decodedFrame: null }),
    )

    expect(stageProps.canvas).toHaveLength(0)
    expect(stageProps.splitHandle).toHaveLength(0)
    expect(
      container.querySelector('[data-raw-export-ready-handoff]'),
    ).not.toBeNull()
  })

  it('leaves the split handle with the committed split while a frame is live', () => {
    const onSplitChange = vi.fn()
    const onSplitReset = vi.fn()
    render(stage({ decodedFrame: acceptedFrame, onSplitChange, onSplitReset }))

    expect(screen.getByTestId('split-handle')).toBeInTheDocument()
    const handle = stageProps.splitHandle.at(-1)!
    expect(handle.value).toBe(0.4)
    expect(handle.onChange).toBe(onSplitChange)
    expect(handle.onReset).toBe(onSplitReset)
    expect(handle.onPreviewChange).toBeUndefined()
  })

  it('opens the RAW picker from the empty upload dock and follows engine readiness', async () => {
    const { container, rerender } = render(
      stage({ hasImage: false, runtimeReadinessState: 'pending' }),
    )

    expect(screen.getByText('Waking RAW engine')).toBeInTheDocument()
    const upload = screen.getByRole('button', {
      name: /finish a raw with a lut/i,
    })
    expect(upload).toBeEnabled()
    const input = container.querySelector<HTMLInputElement>(
      '.raw-lab-stage-frame input[type="file"]',
    )!
    const inputClick = vi.spyOn(input, 'click').mockImplementation(() => {})
    await userEvent.click(upload)
    expect(inputClick).toHaveBeenCalledTimes(1)

    rerender(stage({ hasImage: false, runtimeReadinessState: 'ready' }))
    expect(screen.getByText('RAW engine ready')).toBeInTheDocument()
  })

  it('keeps a loaded stage drop-only instead of a picker target', async () => {
    const onRawDrop = vi.fn()
    const file = new File(['raw'], 'photo.dng', { type: 'image/x-adobe-dng' })
    const { container } = render(stage({ onRawDrop }))
    const stageFrame = container.querySelector('.raw-lab-stage-frame')!
    const inputClick = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => {})

    expect(stageFrame).not.toHaveAttribute('tabindex')
    await userEvent.click(stageFrame)
    expect(inputClick).not.toHaveBeenCalled()

    fireEvent.drop(stageFrame, { dataTransfer: { files: [file] } })
    expect(onRawDrop).toHaveBeenCalledWith([file])
    inputClick.mockRestore()
  })

  it('mounts no split handle where the split is turned off', () => {
    render(stage({ decodedFrame: acceptedFrame, splitEnabled: false }))
    expect(stageProps.splitHandle).toHaveLength(0)
  })

  it('tells an export handoff from a restore once the preview is released', () => {
    const { container, rerender } = render(
      stage({ previewSuspended: true, isProcessing: true, phase: 'exporting' }),
    )
    const state = () =>
      container
        .querySelector('.raw-lab-stage')
        ?.getAttribute('data-preview-state')

    expect(state()).toBe('exporting-released')
    expect(
      container.querySelector('[data-raw-export-processing-handoff]'),
    ).not.toBeNull()

    rerender(
      stage({ previewSuspended: true, isProcessing: true, phase: 'decoding' }),
    )
    expect(state()).toBe('restoring-released')
  })
})
