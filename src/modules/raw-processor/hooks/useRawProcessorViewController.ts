import { lookSourceSha256 } from '@lumaforge/render-engine/manifest'
import { useCallback, useEffect, useState } from 'react'

import type {
  PipelineStats,
  RawProcessingPipeline,
} from '~/lib/webgpu/raw-processing-pipeline'

import { RAW_FILE_ACCEPT } from '../components/Dropzone'
import { setPreviewExtendedRange } from '../state/hdr-preview.atoms'
import { useRawRuntimeReadiness } from './stages/ingest/useRawRuntimeReadiness'
import { useCapabilityGate } from './useCapabilityGate'
import { useHiddenFilePicker } from './useHiddenFilePicker'
import { useOnlineLutSources } from './useOnlineLutSources'
import type { UseRawWorkflowReturn } from './useRawWorkflow.types'

type RawRouteLocation = {
  search: string
  pathname: string
}

interface UseRawProcessorViewControllerInput {
  rawRouteLocation: RawRouteLocation
  workflow: UseRawWorkflowReturn
}

export function useRawProcessorViewController({
  rawRouteLocation,
  workflow,
}: UseRawProcessorViewControllerInput) {
  const {
    status,
    hasImage,
    loadFile,
    loadLook,
    loadOnlineEntry,
    resetCompareView,
    exportImage,
    reset,
    updateStats,
    pipelineRef,
    rawRuntimeHost,
  } = workflow
  const onlineLutSources = useOnlineLutSources({
    search: rawRouteLocation.search,
    pathname: rawRouteLocation.pathname,
    loadOnlineEntry,
    appliedSourceSha256: lookSourceSha256(workflow.activeLook?.source),
  })
  const { runtimeReadinessState, triggerRawRuntimePrewarm } =
    useRawRuntimeReadiness(rawRuntimeHost)
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false)
  const [cpuPreviewBannerDismissed, setCpuPreviewBannerDismissed] =
    useState(false)
  const [previewFrameEl, setPreviewFrameEl] = useState<HTMLDivElement | null>(
    null,
  )

  const handleFileDrop = useCallback(
    (files: File[]) => {
      if (files.length > 0) {
        loadFile(files[0])
      }
    },
    [loadFile],
  )

  const handleLookDrop = useCallback(
    (files: File[]) => (files.length > 0 ? loadLook(files[0]) : undefined),
    [loadLook],
  )

  // The export command takes no choices. A surface that still hands over a
  // quality/fidelity pair has it ignored: the JPEG quality is fixed.
  const handleExport = useCallback(() => {
    void exportImage()
  }, [exportImage])

  const replacePicker = useHiddenFilePicker({
    accept: RAW_FILE_ACCEPT.join(','),
    onFile: (file) => {
      void loadFile(file)
    },
  })

  const { open: openReplacePicker } = replacePicker
  const handleReplaceFile = useCallback(() => {
    openReplacePicker()
  }, [openReplacePicker])

  const handleStatsUpdate = useCallback(
    (newStats: PipelineStats) => {
      updateStats(newStats)
    },
    [updateStats],
  )

  // The published canvas also tells the HDR preview whether it shows values
  // above SDR white; with none published, nothing does.
  const handlePipelineChange = useCallback(
    (pipeline: RawProcessingPipeline | null) => {
      pipelineRef.current = pipeline
      setPreviewExtendedRange(
        pipeline?.getCapabilities().extendedRange === true,
      )
    },
    [pipelineRef],
  )

  // Resetting the compare view puts the split back at 50% and the photo
  // back at fit: a centred split over a zoomed crop is not the side by side
  // the reset promises. It is one guarded write, so a refused reset leaves
  // the viewport alone too. The stage's own double-click still resets the
  // viewport alone.
  const handleCompareReset = useCallback(() => {
    resetCompareView()
  }, [resetCompareView])

  const requestSessionReset = useCallback(() => {
    setResetConfirmationOpen(true)
  }, [])

  const confirmSessionReset = useCallback(() => {
    setResetConfirmationOpen(false)
    reset()
  }, [reset])

  useEffect(() => {
    if (!hasImage) setResetConfirmationOpen(false)
  }, [hasImage])

  const isProcessing =
    status === 'warming' ||
    status === 'loading' ||
    status === 'decoding' ||
    status === 'processing' ||
    status === 'exporting'
  const capability = useCapabilityGate()
  const isCpuMode = capability.ready && capability.previewMode === 'cpu'
  const cpuPreviewReason =
    capability.supportStatus === 'degraded'
      ? capability.reason
      : 'webgpu-unavailable'

  return {
    workflow,
    onlineLutSources,
    runtimeReadinessState,
    triggerRawRuntimePrewarm,
    resetConfirmationOpen,
    setResetConfirmationOpen,
    cpuPreviewBannerDismissed,
    setCpuPreviewBannerDismissed,
    previewFrameEl,
    setPreviewFrameEl,
    handleFileDrop,
    handleLookDrop,
    handleExport,
    handleReplaceFile,
    handleStatsUpdate,
    handlePipelineChange,
    handleCompareReset,
    requestSessionReset,
    confirmSessionReset,
    replacePicker,
    isProcessing,
    isCpuMode,
    cpuPreviewReason,
  }
}
