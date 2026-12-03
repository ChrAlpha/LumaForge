import type { PreviewHistogramState } from '@lumaforge/luma-color-runtime'
import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useI18n } from '~/lib/i18n'
import { jotaiStore } from '~/lib/jotai'

import type { UseOnlineLutSourcesResult } from '../hooks/useOnlineLutSources'
import type { RawTransformFeature } from '../hooks/useRawTransformFeature'
import type { UseRawWorkflowReturn } from '../hooks/useRawWorkflow.types'
import { deriveLutContractExportRefusal } from '../model/derive-session'
import { lookContractState, lookPageState } from '../services/look/active-look'
import type { LookLoadOutcome } from '../services/look/orchestrate-look-load'
import type { HdrPreviewChoice } from '../services/preview/hdr-preview-output'
import type { ActionAvailability } from '../services/surface/derive-tool-availability'
import { deriveToolAvailability } from '../services/surface/derive-tool-availability'
import type { ExportActionReason } from '../services/surface/raw-reason'
import { resolvePreviewLookReason } from '../services/surface/raw-reason'
import { setHdrExport } from '../state/export-options.atoms'
import {
  resetActiveHdrPreview,
  setHdrPreviewChoice,
} from '../state/hdr-preview.atoms'
import { previewHistogramStateAtom } from '../state/histogram.atoms'
import { usePipelineStatsValue } from '../state/workflow.atoms'
import type { CpuPreviewNotice } from './CpuPreviewBanner'
import type { RawRuntimeReadinessState } from './raw-runtime-readiness'
import type {
  ExportInterruptionNote,
  RawToolCommands,
  RawWorkflowSurfaceState,
} from './RawWorkflowContext'
import {
  RawPreviewHistogramContext,
  RawPreviewStatsContext,
  RawToolCommandsContext,
  RawWorkflowContext,
} from './RawWorkflowContext'

interface RawWorkflowToolProviderProps {
  transform?: RawTransformFeature
  workflow: UseRawWorkflowReturn
  onlineLutSources: UseOnlineLutSourcesResult
  isCpuMode: boolean
  cpuPreviewNotice?: CpuPreviewNotice
  isProcessing: boolean
  runtimeReadinessState: RawRuntimeReadinessState
  previewFrameEl: HTMLDivElement | null
  onReplaceFile: () => void
  onResetSession: () => void
  onCompareReset: () => void
  onLookDrop: (files: File[]) => void
  onExport: RawToolCommands['onExport']
  onPrepareRuntime: () => void
  children: ReactNode
}

function getAspect(size: { width: number; height: number } | null | undefined) {
  return size && size.width > 0 && size.height > 0
    ? size.width / size.height
    : null
}

const INTERRUPTED_NOTE: ExportInterruptionNote = { kind: 'interrupted' }

/**
 * The preview stats as the surfaces show them, with the decoded preview's
 * size over the renderer's own. It reads the store itself, so a new frame
 * timing renders this gate and what names it, not the provider above it.
 */
function PreviewStatsGate({
  decodedPreviewSize,
  children,
}: {
  decodedPreviewSize: { width: number; height: number } | null
  children: ReactNode
}) {
  const stats = usePipelineStatsValue()
  const shown = useMemo(
    () =>
      stats
        ? {
            processTime: stats.processTime,
            inputSize: stats.inputSize,
            previewSize: decodedPreviewSize ?? stats.previewSize,
          }
        : null,
    [decodedPreviewSize, stats],
  )
  return (
    <RawPreviewStatsContext value={shown}>{children}</RawPreviewStatsContext>
  )
}

/**
 * The measured preview histogram, unless the preview on screen is not what
 * it measured: a committed Transform reframes the photo, and the CPU preview
 * runs no histogram. It reads the store itself, so a new histogram renders
 * this gate and what draws the histogram, not the provider above it.
 */
function PreviewHistogramGate({
  transformActive,
  isCpuMode,
  children,
}: {
  transformActive: boolean
  isCpuMode: boolean
  children: ReactNode
}) {
  const { t } = useI18n()
  const measured = useAtomValue(previewHistogramStateAtom, {
    store: jotaiStore,
  })
  const histogram = useMemo<PreviewHistogramState>(
    () =>
      transformActive
        ? {
            state: 'unsupported',
            reason: t('raw.transform.histogramUnavailable'),
          }
        : isCpuMode
          ? {
              state: 'unsupported',
              reason: t('raw.preview.cpuDegraded.banner'),
            }
          : measured,
    [isCpuMode, measured, t, transformActive],
  )
  return (
    <RawPreviewHistogramContext value={histogram}>
      {children}
    </RawPreviewHistogramContext>
  )
}

/**
 * The previous context value while every field is the same one, so a
 * surface reading the context skips a provider render that moves nothing in
 * it (a scrub moves the photo, not the export decisions).
 */
function useShallowStable<Value extends object>(value: Value): Value {
  const ref = useRef(value)
  const previous = ref.current
  if (previous !== value) {
    const keys = Object.keys(value) as (keyof Value)[]
    const same =
      keys.length === Object.keys(previous).length &&
      keys.every((key) => Object.is(previous[key], value[key]))
    if (!same) ref.current = value
  }
  return ref.current
}

/**
 * The note for the loaded source's interruption hint. It names no source,
 * dimensions or attempt, and it is not a recovery entry: only the explicit
 * Export starts an export.
 */
function toInterruptionNote(
  exportInterrupted: boolean | undefined,
): ExportInterruptionNote | null {
  return exportInterrupted ? INTERRUPTED_NOTE : null
}

/**
 * Why an export action the policy refuses is refused: the policy's own
 * reason when it names one, otherwise the workflow's.
 */
function exportActionReason<WorkflowReason>(
  action: ActionAvailability,
  workflowReason: WorkflowReason | undefined,
): ExportActionReason<WorkflowReason> | undefined {
  if (action.available) return undefined
  if (action.reason) return { source: 'surface', code: action.reason }
  return workflowReason === undefined
    ? undefined
    : { source: 'workflow', reason: workflowReason }
}

/** `edit`, refused whenever `refused` reads true at the moment it is called. */
function unlessRefused<Args extends unknown[], Result>(
  refused: { readonly current: boolean },
  edit: (...args: Args) => Result,
) {
  return (...args: Args): Result | undefined =>
    refused.current ? undefined : edit(...args)
}

/** What the tool commands call, as the provider last rendered it. */
interface ToolCommandTargets {
  workflow: UseRawWorkflowReturn
  onLookDrop: (files: File[]) => void
  onExport: () => void
  onCompareReset: () => void
  onReplaceFile: () => void
  onResetSession: () => void
  onPrepareRuntime: () => void
  /** The action policy's full-resolution and HQ preview export decisions. */
  fullExportAvailable: boolean
  hqExportAvailable: boolean
  /** The action policy's decision on the HDR gain map option. */
  hdrExportAvailable: boolean
  /** The action policy's decision on the HDR preview views. */
  hdrPreviewAvailable: boolean
}

/**
 * Commands that keep their identity for the provider's lifetime. Each reads
 * its target when it is called, so a callback held from an earlier render
 * reaches the current workflow and the current decisions: edits refuse while
 * `editsRefused` reads true, and each export runs only where the action
 * policy allows it.
 */
function createToolCommands(
  latest: { readonly current: ToolCommandTargets },
  editsRefused: { readonly current: boolean },
): RawToolCommands {
  const edit = <Args extends unknown[], Result>(
    target: (targets: ToolCommandTargets) => (...args: Args) => Result,
  ) =>
    unlessRefused(editsRefused, (...args: Args) =>
      target(latest.current)(...args),
    )
  const forward =
    <Args extends unknown[], Result>(
      target: (targets: ToolCommandTargets) => (...args: Args) => Result,
    ) =>
    (...args: Args): Result =>
      target(latest.current)(...args)
  return {
    onIntensityChange: edit((to) => to.workflow.setIntensity),
    onToneChange: edit((to) => to.workflow.setToneParams),
    onToneReset: edit((to) => to.workflow.resetTone),
    onColorChange: edit((to) => to.workflow.setColorParams),
    onColorReset: edit((to) => to.workflow.resetColor),
    onSelectiveColorChange: edit((to) => to.workflow.setSelectiveColorBand),
    onSelectiveColorReset: edit((to) => to.workflow.resetSelectiveColor),
    onLookLoad: edit((to) => to.onLookDrop),
    onLookClear: edit((to) => to.workflow.clearLook),
    onLookContractTry: edit((to) => to.workflow.tryLookContract),
    onLookKeep: edit((to) => to.workflow.keepLook),
    onLookOpen: edit((to) => to.workflow.openLook),
    onLookRemove: edit((to) => to.workflow.removeLook),
    onLookExport: edit((to) => to.workflow.exportLook),
    onLookCompile: edit((to) => to.workflow.compileLook),
    onCompiledTake: edit((to) => to.workflow.takeCompiled),
    onCompiledCardWrite: edit((to) => to.workflow.writeCompiledToCard),
    onLookVerify: edit((to) => to.workflow.verifyFile),
    onRecipeStart: edit((to) => to.workflow.startRecipe),
    onRecipeEdit: edit((to) => to.workflow.editRecipe),
    onRecipeSample: forward((to) => to.workflow.sampleLookInputAt),
    onViewModeChange: forward((to) => to.workflow.setViewMode),
    onCompareSplitChange: forward((to) => to.workflow.setCompareSplit),
    onCompareReset: forward((to) => to.onCompareReset),
    // An export replaces the controls that chose an HDR preview view, so
    // the preview returns to SDR as the export starts.
    onExport: () => {
      const targets = latest.current
      if (!targets.fullExportAvailable) return
      resetActiveHdrPreview()
      targets.onExport()
    },
    onHdrExportChange: (on: boolean) => {
      if (!latest.current.hdrExportAvailable) return
      if (!on) resetActiveHdrPreview()
      setHdrExport(on)
    },
    onHdrPreviewChange: (choice: HdrPreviewChoice) => {
      if (latest.current.hdrPreviewAvailable) setHdrPreviewChoice(choice)
    },
    onPreviewExport: () => {
      const targets = latest.current
      if (!targets.hqExportAvailable) return undefined
      resetActiveHdrPreview()
      return targets.workflow.exportPreviewImage()
    },
    onShareExport: forward((to) => to.workflow.shareExportResult),
    onDownloadExport: forward((to) => to.workflow.downloadExportResult),
    onDownloadExportManifest: forward(
      (to) => to.workflow.downloadExportManifest,
    ),
    onCopyExport: forward((to) => to.workflow.copyExportResult),
    onReplaceFile: forward((to) => to.onReplaceFile),
    onResetSession: forward((to) => to.onResetSession),
    onPrepareRuntime: forward((to) => to.onPrepareRuntime),
  }
}

export function RawWorkflowToolProvider({
  transform,
  workflow,
  onlineLutSources,
  isCpuMode,
  cpuPreviewNotice,
  isProcessing,
  runtimeReadinessState,
  previewFrameEl,
  onReplaceFile,
  onResetSession,
  onCompareReset,
  onLookDrop,
  onExport,
  onPrepareRuntime,
  children,
}: RawWorkflowToolProviderProps) {
  const previewSuspended = workflow.previewSuspended === true
  // While export holds the preview released, an edit would discard the
  // delivered JPEG, so edits refuse until the preview is restored. The state
  // is read when an edit is called: a scrub, a deferred strength step or a
  // panel still leaving the screen is refused through the callbacks it holds
  // from an earlier render. Delivery, Export and Restore stay open.
  const editsRefusedRef = useRef(previewSuspended)
  editsRefusedRef.current = previewSuspended
  // Filled in below, once the action policy has decided this render; the
  // commands read it only when they are called.
  const commandTargetsRef = useRef<ToolCommandTargets>(null!)
  const [commands] = useState(() =>
    createToolCommands(commandTargetsRef, editsRefusedRef),
  )
  const editableTransform = useMemo(
    () =>
      transform && {
        ...transform,
        setMode: unlessRefused(editsRefusedRef, transform.setMode),
        setManual: unlessRefused(editsRefusedRef, transform.setManual),
        setConstrainCrop: unlessRefused(
          editsRefusedRef,
          transform.setConstrainCrop,
        ),
        reset: unlessRefused(editsRefusedRef, transform.reset),
      },
    [transform],
  )
  // A catalog look applies on load, so a load is refused with the outcome
  // the one-load lock already uses, and one still downloading is cancelled.
  const editableOnlineLutSources = useMemo(
    () => ({
      ...onlineLutSources,
      loadEntry: (entryId: string) =>
        editsRefusedRef.current
          ? Promise.resolve<LookLoadOutcome>('aborted')
          : onlineLutSources.loadEntry(entryId),
    }),
    [onlineLutSources],
  )
  const { loadingEntryId, cancelEntryLoad } = onlineLutSources
  useEffect(() => {
    if (previewSuspended && loadingEntryId) cancelEntryLoad()
  }, [cancelEntryLoad, loadingEntryId, previewSuspended])
  const transformActive = transform?.active === true
  const transformOverlayShown = transform?.showOverlay === true
  // Until the session holds the geometry the preview rendered, neither
  // export may run: full resolution would write another framing, and the HQ
  // preview never applies Transform. The action policy decides both exports
  // from this fact, every export surface reads its decision, and the
  // callbacks refuse too, so no surface can route around it.
  const transformExportBlock = transform?.exportBlock ?? null
  // What each surface may offer, from the one action policy. A refused
  // compare command is refused by the workflow itself when it runs, so the
  // surfaces receive the real commands and read their availability here.
  const {
    hasImage,
    status,
    canExport: workflowCanExport,
    exportRefusal,
    canPreviewExport: workflowCanPreviewExport,
    previewExportRefusal,
    exportResult,
  } = workflow
  // The workflow's refusal is the applied LUT's colour contract, and only
  // that: choosing a contract is then the way forward.
  const lutContractRefusal = deriveLutContractExportRefusal(workflow.activeLook)
  const lookContractBlocksExport =
    !workflowCanExport &&
    lutContractRefusal !== undefined &&
    exportRefusal?.code === lutContractRefusal.code
  // What the Transform preview observes of its frame. Its capture schedule
  // stays with the preview; the tool's commands read only these facts.
  const hasTransform = transform !== undefined
  const transformCanCapture = transform?.available === true
  const transformWorkerReady = transform?.preview.ready === true
  const transformCaptureFailed = transform?.captureError === true
  const transformCurrent = transform?.current === true
  const transformPreview = useMemo(
    () =>
      hasTransform
        ? {
            canCapture: transformCanCapture,
            workerReady: transformWorkerReady,
            captureFailed: transformCaptureFailed,
            current: transformCurrent,
          }
        : null,
    [
      hasTransform,
      transformCanCapture,
      transformCaptureFailed,
      transformCurrent,
      transformWorkerReady,
    ],
  )
  // Strength acts on a look whose contract resolves, nothing else.
  const hasActiveLook = workflow.activeLook !== null
  const hasAppliedLook = workflow.activeLook?.state.kind === 'look'
  const toolAvailability = useMemo(() => {
    const facts = {
      hasImage,
      status,
      executor: isCpuMode ? ('cpu' as const) : ('webgpu' as const),
      previewSuspended,
      transformActive,
      transformOverlayShown,
      transformExportBlock,
      hasActiveLook,
      hasAppliedLook,
      canExport: workflowCanExport,
      lookContractBlocksExport,
      canPreviewExport: workflowCanPreviewExport,
      hasExportResult: exportResult != null,
      transformPreview,
    }
    return {
      desktop: deriveToolAvailability({ ...facts, surface: 'desktop' }),
      mobile: deriveToolAvailability({ ...facts, surface: 'mobile' }),
    }
  }, [
    hasActiveLook,
    hasAppliedLook,
    exportResult,
    hasImage,
    isCpuMode,
    lookContractBlocksExport,
    previewSuspended,
    status,
    transformActive,
    transformExportBlock,
    transformOverlayShown,
    transformPreview,
    workflowCanExport,
    workflowCanPreviewExport,
  ])
  // Both surfaces refuse full and HQ export alike once they reach their
  // export controls, and desktop always reaches them, so its decisions are
  // the ones every export panel states. Transform names a block only where
  // the workflow has nothing earlier to say.
  const { fullExport, hqExport, hdrExport, hdrPreview } =
    toolAvailability.desktop
  commandTargetsRef.current = {
    workflow,
    onLookDrop,
    onExport,
    onCompareReset,
    onReplaceFile,
    onResetSession,
    onPrepareRuntime,
    fullExportAvailable: fullExport.available,
    hqExportAvailable: hqExport.available,
    hdrExportAvailable: hdrExport.available,
    hdrPreviewAvailable: hdrPreview.available,
  }
  // The reasons and facts below are rebuilt only when what they say moves,
  // so the memoized export and file-facts tools skip a workflow render that
  // leaves them alone (a scrub, a histogram result).
  const disabledReason = useMemo(
    () => exportActionReason(fullExport, exportRefusal),
    [exportRefusal, fullExport],
  )
  const previewExportDisabledReason = useMemo(
    () => exportActionReason(hqExport, previewExportRefusal),
    [hqExport, previewExportRefusal],
  )
  const decodedWidth = workflow.decodedImageRef.current?.width
  const decodedHeight = workflow.decodedImageRef.current?.height
  const decodedPreviewSize = useMemo(
    () =>
      decodedWidth !== undefined && decodedHeight !== undefined
        ? { width: decodedWidth, height: decodedHeight }
        : null,
    [decodedHeight, decodedWidth],
  )
  const transformFrame = transform?.showOverlay
    ? transform.preview.result?.frame
    : undefined
  const previewAspect =
    getAspect(transformFrame) ?? getAspect(decodedPreviewSize)
  // The reason is the look's: the photo and the reference scene leave out
  // the same look alike.
  const { activeLook } = workflow
  const previewLookReason = resolvePreviewLookReason(activeLook)
  const lookContract = useMemo(
    () => (activeLook ? lookContractState(activeLook) : null),
    [activeLook],
  )
  const lookPage = useMemo(
    () => (activeLook ? lookPageState(activeLook) : null),
    [activeLook],
  )
  // The CPU preview has no split surface for a photo, though it can still
  // show the original; before a source the reference scene draws its own
  // split on either executor.
  const compareSupported = !isCpuMode || !workflow.hasImage
  const value = useShallowStable<RawWorkflowSurfaceState>({
    transform: editableTransform,
    fileName: workflow.sourceFileName,
    toolAvailability,
    // What the stage shows; a committed Transform shows the processed photo
    // alone.
    viewMode: transformActive
      ? 'processed'
      : !compareSupported && workflow.viewMode === 'compare'
        ? 'processed'
        : workflow.viewMode,
    compareSupported,
    lookContract,
    lookPage,
    lookLibrary: workflow.lookLibrary,
    previewLookReason,
    onlineLutSources: editableOnlineLutSources,
    // Full resolution reproduces a committed geometry, so it stays
    // available once the preview has rendered it.
    canExport: fullExport.available,
    disabledReason,
    // Only when the contract is the reason export states; an earlier
    // gate (the source still loading, or Transform) would make the
    // action a detour.
    exportBlockedByLookContract:
      lookContractBlocksExport && disabledReason?.source === 'workflow',
    deliveredExportSize: workflow.deliveredExportSize ?? null,
    canPreviewExport: hqExport.available,
    previewExportDisabledReason,
    isProcessing,
    runtimeReadinessState,
    previewSuspended,
    exportResult: workflow.exportResult,
    exportShareCapability: workflow.exportShareCapability,
    interruptionNote: toInterruptionNote(workflow.exportInterrupted),
    hasImage: workflow.hasImage,
    supportLevel: workflow.supportLevel,
    metadata: workflow.loadedImage.metadata,
    previewFrameEl: transformActive ? null : previewFrameEl,
    previewAspect,
    cpuPreviewNotice,
  })

  return (
    <RawWorkflowContext value={value}>
      <RawToolCommandsContext value={commands}>
        <PreviewStatsGate decodedPreviewSize={decodedPreviewSize}>
          <PreviewHistogramGate
            transformActive={transformActive}
            isCpuMode={isCpuMode}
          >
            {children}
          </PreviewHistogramGate>
        </PreviewStatsGate>
      </RawToolCommandsContext>
    </RawWorkflowContext>
  )
}
