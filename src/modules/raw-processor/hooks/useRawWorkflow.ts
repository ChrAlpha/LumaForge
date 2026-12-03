import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { createLookAccess } from '~/lib/looks/look-access'

import { hasActiveExport } from '../services/export/export-state'
import { reconcileActiveLook } from '../services/look/orchestrate-look-load'
import { sampleLookInput } from '../services/look/sample-look-input'
import { getHdrExport, useHdrExportValue } from '../state/export-options.atoms'
import {
  useDetachedPreviewViewValue,
  useSetDetachedPreviewView,
} from '../state/preview-view.atoms'
import { useCurrentSession } from '../state/session.atoms'
import {
  getConfirmedLook,
  getPipelineStats,
  rawWorkflowStore,
  useConfirmedLookValue,
  useErrorMessageValue,
  usePipelineFactsValue,
  useProcessingParamsValue,
  useProcessingStatusValue,
  useProgressValue,
  useSetPipelineStats,
} from '../state/workflow.atoms'
import { useOriginalReference } from './stages/compare/useOriginalReference'
import { useRawCompareStage } from './stages/compare/useRawCompareStage'
import { useExportDerivedState } from './stages/export/useExportDerivedState'
import { useExportGraphInvalidation } from './stages/export/useExportGraphInvalidation'
import { useExportInterruptionState } from './stages/export/useExportInterruptionState'
import { useExportResourceManagement } from './stages/export/useExportResourceManagement'
import { useExportResultActions } from './stages/export/useExportResultActions'
import { useFullResExportAction } from './stages/export/useFullResExportAction'
import { useHqPreviewExportAction } from './stages/export/useHqPreviewExportAction'
import { useRawIngestStage } from './stages/ingest/useRawIngestStage'
import { useRawRuntimeControls } from './stages/ingest/useRawRuntimeControls'
import { useRawSourceState } from './stages/ingest/useRawSourceState'
import { useLookLibraryView } from './stages/look/useLookLibraryView'
import { useRawLookStage } from './stages/look/useRawLookStage'
import { useDecodedPreviewResource } from './stages/preview/useDecodedPreviewResource'
import { useEmbeddedPreviewUrlLifecycle } from './stages/preview/useEmbeddedPreviewUrlLifecycle'
import { usePreviewPipelineEvacuation } from './stages/preview/usePreviewPipelineEvacuation'
import { useRestorePreviewAfterExport } from './stages/preview/useRestorePreviewAfterExport'
import { useRawPreviewTransform } from './useRawPreviewTransform'
import type { UseRawWorkflowReturn } from './useRawWorkflow.types'
import { useRawWorkflowActions } from './useRawWorkflowActions'
import { useRawWorkflowRefs } from './useRawWorkflowRefs'

/** A frame belongs to the session the store holds when it is accepted. */
function getCurrentSessionId(): string | null {
  return rawWorkflowStore.getSession()?.id ?? null
}

export type { UseRawWorkflowReturn } from './useRawWorkflow.types'

export function useRawWorkflow(): UseRawWorkflowReturn {
  const colorIntent = useProcessingParamsValue()
  const detachedView = useDetachedPreviewViewValue()
  const setDetachedView = useSetDetachedPreviewView()
  const look = useConfirmedLookValue()
  const status = useProcessingStatusValue()
  const error = useErrorMessageValue()
  const progress = useProgressValue()
  // The facts alone: the timings a preview render reports are the stats
  // provider's, so a new timing leaves the workflow as it was.
  const previewFacts = usePipelineFactsValue()
  const setStats = useSetPipelineStats()
  const [session] = useCurrentSession()

  const runtime = useRawWorkflowRefs()
  const { rawRuntimeHost, decodedImageRef, rawRenderExposureRef } = runtime
  const { view: _view, ...compareStage } = useRawCompareStage({
    detachedView,
    setDetachedView,
    session,
    decodedImageRef,
  })
  const { scheduleToast, dismissError, updateStats } = useRawWorkflowActions({
    isMountedRef: runtime.isMountedRef,
    status,
    setError: rawWorkflowStore.setError,
    setStatus: rawWorkflowStore.setStatus,
    setStats,
    getStats: getPipelineStats,
  })
  const sourceState = useRawSourceState({ session, status })
  const { hasImage, loadedImage, displaySource } = sourceState
  const rawRenderExposure =
    decodedImageRef.current?.renderExposure ?? rawRenderExposureRef.current
  const { abortRuntimeWork, abortExportWork } = useRawRuntimeControls({
    cancelHostSession: rawRuntimeHost.cancelSession,
    runtimeWorkSessionIdRef: runtime.runtimeWorkSessionIdRef,
    exportAbortControllerRef: runtime.exportAbortControllerRef,
  })

  // Export evacuates the preview through the host: its session lease ends,
  // then its decode worker stops before the export worker starts. The export
  // keeps its own controller, so neither step can cancel the export.
  const previewRuntime = useMemo(
    () => ({
      cancel: abortRuntimeWork,
      terminate: rawRuntimeHost.terminateDecodeBridge,
    }),
    [abortRuntimeWork, rawRuntimeHost],
  )

  const { registerExportResultResource, queueExportResultResourceDisposal } =
    useExportResourceManagement(runtime)

  const { invalidateExportGraph } = useExportGraphInvalidation({
    ...runtime,
    ...rawWorkflowStore,
    abortExportWork,
    queueExportResultResourceDisposal,
  })
  // A look landing while an export runs or holds the preview released would
  // cancel that export or discard its JPEG, so it never lands then. The
  // export state is read from the store when the look is about to land.
  const previewSuspendedRef = useRef(false)
  const canChangeLook = useCallback(
    () =>
      !previewSuspendedRef.current &&
      !hasActiveExport(
        runtime.exportAbortControllerRef.current,
        rawWorkflowStore.getSession(),
      ),
    [runtime],
  )
  // Transform events reduce the session in the store when they land; every
  // export reader reads the store, so none needs a copy kept in step.
  const { transform } = useRawPreviewTransform({
    session,
    getSession: rawWorkflowStore.getSession,
    setSession: rawWorkflowStore.setSession,
    invalidateExportGraph,
  })

  // The look engine and library live as long as the workflow: unmounting
  // closes the library and ends the engine's worker.
  const [looks] = useState(createLookAccess)
  useEffect(() => {
    looks.open()
    return looks.close
  }, [looks])
  const { cancelLookFileLoad, ...lookStage } = useRawLookStage({
    looks,
    scheduleToast,
    invalidateExportGraph,
    canChangeLook,
  })
  // A recipe's source: what the look receives at a point of the frame on
  // screen, under the edits and look the store holds now.
  const sampleLookInputAt = useCallback(
    (u: number, v: number) => {
      const image = decodedImageRef.current
      const active = rawWorkflowStore.getActiveLook()
      if (!image || active?.state.kind !== 'look') return null
      return sampleLookInput({
        image,
        u,
        v,
        intent: rawWorkflowStore.getColorIntent(),
        look: active.state.look,
      })
    },
    [decodedImageRef],
  )
  // Read after the effect above opens the library.
  const lookLibrary = useLookLibraryView(looks)
  // The page follows the library: a look it no longer holds is a candidate.
  useEffect(() => {
    if (lookLibrary.status === 'ready')
      reconcileActiveLook(lookLibrary.entries, rawWorkflowStore)
  }, [lookLibrary])

  // Embedded URL cleanup and restore read the session in the store when they
  // run, so a load or reset landing before this rerenders is the source they
  // act on.
  const { revokeCurrentEmbeddedPreviewUrl } = useEmbeddedPreviewUrlLifecycle({
    ...runtime,
    ...rawWorkflowStore,
  })
  const {
    registerCurrentPreviewPipelineForEvacuation,
    setOriginalPreviewPipeline,
  } = usePreviewPipelineEvacuation(runtime)
  const { setDecodedImageRef, decodedFrame } = useDecodedPreviewResource({
    ...runtime,
    invalidateExportGraph,
    getSessionId: getCurrentSessionId,
  })
  const { restorePreviewAfterExport } = useRestorePreviewAfterExport({
    ...runtime,
    ...rawWorkflowStore,
    beginRuntimeSession: rawRuntimeHost.beginSession,
    setDecodedImageRef,
    scheduleToast,
  })

  const {
    interruptionMarkers,
    exportInterruption,
    exportInterruptionRef,
    refreshExportInterruption,
  } = useExportInterruptionState(loadedImage.file)

  const { loadFile, reset } = useRawIngestStage({
    runtime,
    scheduleToast,
    abortRuntimeWork,
    abortExportWork,
    queueExportResultResourceDisposal,
    revokeCurrentEmbeddedPreviewUrl,
    setDecodedImageRef,
  })
  // The host lives as long as the workflow: unmounting terminates its worker,
  // including a warm-up still in flight. This cleanup runs after the ingest
  // lifecycle has cancelled the RAW session on the host, so it finds no
  // session left to dispose, and a remount (StrictMode) finds the host usable
  // again with a fresh history.
  useEffect(() => () => rawRuntimeHost.dispose(), [rawRuntimeHost])

  const exportCommandInput = {
    ...runtime,
    ...rawWorkflowStore,
    getLutData: getConfirmedLook,
    scheduleToast,
    abortExportWork,
    registerExportResultResource,
  }
  const { exportImage } = useFullResExportAction({
    ...exportCommandInput,
    loadedImage,
    session,
    refreshExportInterruption,
    previewRuntime,
    registerCurrentPreviewPipelineForEvacuation,
    revokeCurrentEmbeddedPreviewUrl,
    interruptionMarkers,
  })
  const exportState = useExportDerivedState({
    session,
    activeLook: lookStage.activeLook,
    exportInterruption,
    decodedImageRef,
    status,
    hasImage,
    displaySource,
    sourceFile: loadedImage.file,
    rawRenderExposure,
    previewFacts,
    hdrGainMap: useHdrExportValue(),
  })
  const { previewSuspended, previewExportRefusal } = exportState
  previewSuspendedRef.current = previewSuspended
  // Full-resolution export starts only from an explicit user action. The
  // JPEG quality is fixed; the HDR gain map option is read from the store as
  // the action runs. The loaded source's interruption hint asks it for the
  // safer plan.
  const exportWithInterruptionHistory = useCallback(
    () =>
      exportImage({
        interruption: exportInterruptionRef.current ?? undefined,
        hdrGainMap: getHdrExport(),
      }),
    [exportImage, exportInterruptionRef],
  )
  const exportResultActions = useExportResultActions({
    ...exportCommandInput,
    previewSize: previewFacts?.previewSize,
    toast,
  })
  const { exportPreviewImage } = useHqPreviewExportAction({
    ...exportCommandInput,
    previewSuspended,
    previewExportRefusal,
    queueExportResultResourceDisposal,
    toast,
  })
  // Export commits the look on screen, so a look file still reading or
  // resolving when it starts is dropped rather than held for afterwards.
  useEffect(() => {
    if (status === 'exporting' || previewSuspended) cancelLookFileLoad()
  }, [cancelLookFileLoad, previewSuspended, status])

  const originalReference = useOriginalReference({
    ...runtime,
    sessionId: session?.id ?? null,
    viewMode: compareStage.viewMode,
    previewSuspended,
    decodedFrame,
    displaySource,
  })

  return {
    ...sourceState,
    ...compareStage,
    ...lookStage,
    sampleLookInputAt,
    lookLibrary,
    ...exportState,
    ...exportResultActions,
    ...originalReference,
    transform,
    params: colorIntent,
    decodedImageRef,
    decodedFrame,
    status,
    error,
    progress,
    lutData: look,
    previewFacts,
    exportImage: exportWithInterruptionHistory,
    exportPreviewImage,
    restorePreviewAfterExport,
    setOriginalPreviewPipeline,
    loadFile,
    reset,
    dismissError,
    updateStats,
    pipelineRef: runtime.pipelineRef,
    rawRuntimeHost,
  }
}
