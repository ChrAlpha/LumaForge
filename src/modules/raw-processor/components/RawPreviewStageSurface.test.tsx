import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DecodedPreviewFrame } from '~/lib/preview/preview-frame'

import type { UseRawWorkflowReturn } from '../hooks/useRawWorkflow'
import { RawPreviewStageSurface } from './RawPreviewStageSurface'
import { RawWorkflowContext } from './RawWorkflowContext'
import { toolAvailabilityFixture } from './tool-availability.fixture'

const stageProps = vi.hoisted(() => ({
  cpu: [] as Array<Record<string, unknown>>,
  gpu: [] as Array<Record<string, unknown>>,
  splitHandle: [] as Array<Record<string, unknown>>,
  reference: 0,
  referenceSplitShown: [] as boolean[],
}))

vi.mock('./RawCpuPreviewStage', () => ({
  RawCpuPreviewStage: (props: Record<string, unknown>) => {
    stageProps.cpu.push(props)
    return <div data-testid="cpu-stage" />
  },
}))
vi.mock('./PreviewCanvas', () => ({
  PreviewCanvas: (props: Record<string, unknown>) => {
    stageProps.gpu.push(props)
    return <div data-testid="gpu-preview-canvas" />
  },
}))
vi.mock('./ReferenceRenderStage', () => ({
  ReferenceRenderStage: (props: { splitShown: boolean }) => {
    stageProps.reference += 1
    stageProps.referenceSplitShown.push(props.splitShown)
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
  frameId: 'decoded-frame-2',
  stage: 'bounded-hq',
  width: 400,
  height: 300,
  exposure: {
    kind: 'source-pin',
    value: { ev: 0, multiplier: 1, source: 'identity' },
  },
  quickPredecessorFrameId: 'decoded-frame-1',
}

function workflow(overrides: Partial<UseRawWorkflowReturn>) {
  return {
    hasImage: true,
    loadedImage: { file: new File([], 'photo.dng'), metadata: null },
    previewSuspended: false,
    status: 'ready',
    decodedImageRef: { current: null },
    decodedFrame: null,
    lutData: null,
    embeddedPreviewUrl: null,
    displaySource: 'bounded-hq',
    originalReferenceSnapshot: null,
    originalReferenceFallbackReason: null,
    dualGpuAllowed: false,
    previewViewport: { zoom: 1, panX: 0, panY: 0 },
    compareSplit: 0.5,
    viewMode: 'processed',
    progress: 0,
    progressRecoveryHint: null,
    restorePreviewAfterExport: vi.fn(),
    setCompareSplit: vi.fn(),
    setPreviewViewport: vi.fn(),
    setOriginalPreviewPipeline: vi.fn(),
    requestOriginalReferenceFallback: vi.fn(),
    transform: { state: null, dispatch: vi.fn() },
    ...overrides,
  } as unknown as UseRawWorkflowReturn
}

function renderSurface(
  current: UseRawWorkflowReturn,
  {
    isCpuMode = true,
    isProcessing = false,
    cpuVariant,
    onCompareReset,
    lookTitle = 'Warm',
    transformActive = false,
  }: {
    isCpuMode?: boolean
    isProcessing?: boolean
    cpuVariant?: 'processed' | 'neutral'
    onCompareReset?: () => void
    /** The active look that draws; null without one. */
    lookTitle?: string | null
    transformActive?: boolean
  } = {},
) {
  // The split handle follows the provider's availability for this surface.
  const toolAvailability = toolAvailabilityFixture({
    hasImage: current.hasImage,
    isProcessing,
    previewSuspended: current.previewSuspended,
    compareSupported: !isCpuMode,
    transform: { active: transformActive, exportBlock: null },
    lookTitle,
  })
  return render(
    <RawWorkflowContext value={{ toolAvailability } as never}>
      <RawPreviewStageSurface
        workflow={current}
        isCpuMode={isCpuMode}
        isProcessing={isProcessing}
        runtimeReadinessState={{ status: 'ready' } as never}
        onPrepareRuntime={vi.fn()}
        onRawDrop={vi.fn()}
        onStatsUpdate={vi.fn()}
        onPipelineChange={vi.fn()}
        onPreviewFrameChange={vi.fn()}
        cpuVariant={cpuVariant}
        onCompareReset={onCompareReset}
        transformActive={transformActive}
      />
    </RawWorkflowContext>,
  )
}

describe('rawPreviewStageSurface in CPU preview mode', () => {
  afterEach(() => {
    cleanup()
    stageProps.cpu.length = 0
    stageProps.gpu.length = 0
    stageProps.splitHandle.length = 0
  })

  it('leaves the CPU stage its own toggle by default, and the color to the stage', () => {
    renderSurface(workflow({}))

    const props = stageProps.cpu.at(-1)!
    // The stage reads the stored intent where it draws it.
    expect(props).not.toHaveProperty('color')
    expect(props.variant).toBeUndefined()
  })

  it('passes a controlled CPU variant through unchanged', () => {
    renderSurface(workflow({}), {
      cpuVariant: 'neutral',
    })
    expect(stageProps.cpu.at(-1)!.variant).toBe('neutral')
  })

  it('hands the CPU stage the accepted frame descriptor the workflow published', () => {
    renderSurface(workflow({ decodedFrame: acceptedFrame }))

    const props = stageProps.cpu.at(-1)!
    expect(props.decodedFrame).toBe(acceptedFrame)
  })

  it('hands the CPU stage no descriptor while no accepted frame is live', () => {
    renderSurface(workflow({ decodedFrame: null }))
    expect(stageProps.cpu.at(-1)!.decodedFrame).toBeNull()
  })

  it('renders the CPU stage while the preview is live', () => {
    renderSurface(workflow({}))
    expect(screen.getByTestId('cpu-stage')).toBeInTheDocument()
  })

  it('offers the export-ready handoff with restore once export released the preview', () => {
    const current = workflow({ previewSuspended: true })
    const { container } = renderSurface(current)

    expect(screen.queryByTestId('cpu-stage')).toBeNull()
    expect(screen.queryByTestId('gpu-preview-canvas')).toBeNull()
    expect(
      container.querySelector('[data-raw-export-ready-handoff]'),
    ).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /restore preview/i }))
    expect(current.restorePreviewAfterExport).toHaveBeenCalledOnce()
  })

  it('keeps the released stage behind the processing handoff while export or restore runs', () => {
    const { container } = renderSurface(workflow({ previewSuspended: true }), {
      isProcessing: true,
    })

    expect(screen.queryByTestId('cpu-stage')).toBeNull()
    expect(
      container.querySelector('[data-raw-export-processing-handoff]'),
    ).not.toBeNull()
  })
})

describe('rawPreviewStageSurface in GPU preview mode', () => {
  afterEach(() => {
    cleanup()
    stageProps.gpu.length = 0
    stageProps.splitHandle.length = 0
  })

  it('hands the GPU stage the explicit view, and the color to the stage', () => {
    renderSurface(workflow({ viewMode: 'original' }), { isCpuMode: false })

    const props = stageProps.gpu.at(-1)!
    expect(props.viewMode).toBe('original')
    // The canvas reads the stored intent where it draws it.
    expect(props).not.toHaveProperty('color')
    // Only compare shows the split handle.
    expect(screen.queryByTestId('split-handle')).toBeNull()
  })

  it('writes only committed split changes to the view owner, never through the color setter', () => {
    const current = workflow({ viewMode: 'compare', compareSplit: 0.4 })
    renderSurface(current, { isCpuMode: false })

    expect(stageProps.gpu.at(-1)!.viewMode).toBe('compare')
    const handle = stageProps.splitHandle.at(-1)!
    expect(handle.value).toBe(0.4)
    // Dragging only paints the split; nothing persists until the gesture
    // commits.
    expect(handle.onPreviewChange).toBeUndefined()
    ;(handle.onChange as (split: number) => void)(0.64)

    expect(current.setCompareSplit).toHaveBeenCalledOnce()
    expect(current.setCompareSplit).toHaveBeenLastCalledWith(0.64)
  })

  it('shows no split handle in compare while the surface refuses the split', () => {
    renderSurface(workflow({ viewMode: 'compare' }), {
      isCpuMode: false,
      transformActive: true,
    })
    expect(screen.queryByTestId('split-handle')).toBeNull()
  })

  it('hands the split handle the compare reset as its one reset transaction', () => {
    const current = workflow({ viewMode: 'compare', compareSplit: 0.4 })
    const onCompareReset = vi.fn()
    renderSurface(current, { isCpuMode: false, onCompareReset })

    const handle = stageProps.splitHandle.at(-1)!
    ;(handle.onReset as () => void)()

    expect(onCompareReset).toHaveBeenCalledOnce()
    expect(current.setCompareSplit).not.toHaveBeenCalled()
  })

  it('hands the GPU canvas the accepted frame descriptor the workflow published', () => {
    renderSurface(workflow({ decodedFrame: acceptedFrame }), {
      isCpuMode: false,
    })

    expect(stageProps.gpu.at(-1)!.decodedFrame).toBe(acceptedFrame)
  })

  it('hands the GPU canvas no descriptor while only the embedded preview shows', () => {
    renderSurface(workflow({ displaySource: 'embedded', decodedFrame: null }), {
      isCpuMode: false,
    })

    const props = stageProps.gpu.at(-1)!
    expect(props.displaySource).toBe('embedded')
    expect(props.decodedFrame).toBeNull()
  })

  it('mounts no GPU canvas once export released the preview', () => {
    const { container } = renderSurface(
      workflow({ previewSuspended: true, decodedFrame: null }),
      { isCpuMode: false },
    )

    expect(stageProps.gpu).toHaveLength(0)
    expect(
      container.querySelector('[data-raw-export-ready-handoff]'),
    ).not.toBeNull()
  })
})

describe('rawPreviewStageSurface before a source', () => {
  afterEach(() => {
    cleanup()
    stageProps.reference = 0
    stageProps.referenceSplitShown.length = 0
  })

  it('shows the reference split where the surface allows one, not from the view mode alone', () => {
    const empty = workflow({
      hasImage: false,
      loadedImage: { file: null, metadata: null },
      viewMode: 'compare',
    })
    renderSurface(empty, { isCpuMode: true })
    expect(stageProps.referenceSplitShown.at(-1)).toBe(true)
    cleanup()

    // Without a look that draws there is nothing to split.
    renderSurface(empty, { isCpuMode: false, lookTitle: null })
    expect(stageProps.referenceSplitShown.at(-1)).toBe(false)
    cleanup()

    renderSurface(workflow({ ...empty, viewMode: 'processed' }), {
      isCpuMode: false,
    })
    expect(stageProps.referenceSplitShown.at(-1)).toBe(false)
  })

  it('draws the reference render only while no RAW is opened or loading', () => {
    renderSurface(
      workflow({
        hasImage: false,
        loadedImage: { file: null, metadata: null },
      }),
      {
        isCpuMode: false,
      },
    )
    expect(stageProps.reference).toBeGreaterThan(0)
    cleanup()
    stageProps.reference = 0

    // A RAW being opened or replaced: its session exists, its preview not yet.
    renderSurface(workflow({ hasImage: false }), {
      isCpuMode: false,
      isProcessing: true,
    })
    expect(stageProps.reference).toBe(0)
  })
})
