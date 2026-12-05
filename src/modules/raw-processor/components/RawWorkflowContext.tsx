import type {
  HSLBandId,
  HSLBandShift,
  LUTColorProfile,
  PreviewHistogramState,
  RecipeRgb,
} from '@lumaforge/luma-color-runtime'
import type { Atom } from 'jotai'
import { atom, useAtomValue } from 'jotai'
import { createContext, useContext } from 'react'

import type { MessageKey } from '~/lib/i18n'
import { jotaiStore } from '~/lib/jotai'
import type { ImageMetadata } from '~/lib/raw/decoder'
import type { PipelineStats } from '~/lib/webgpu/raw-processing-pipeline'

import type { LookLibraryView } from '../hooks/stages/look/useLookLibraryView'
import type { UseOnlineLutSourcesResult } from '../hooks/useOnlineLutSources'
import type { RawTransformFeature } from '../hooks/useRawTransformFeature'
import type {
  ExportResult,
  ExportShareCapability,
} from '../model/export-result'
import type { SupportLevel } from '../model/session'
import type { DeliveredExportSize } from '../services/export/export-readiness'
import type {
  LookContractState,
  LookPageState,
} from '../services/look/active-look'
import type {
  CardWriteOutcome,
  CompiledOutcome,
  CompileOrder,
  CompileOutcome,
} from '../services/look/compile-look'
import type { RecipeDraft } from '../services/look/recipe-draft'
import type {
  VerifyOrder,
  VerifyOutcome,
} from '../services/look/verify-look-file'
import type { HdrPreviewChoice } from '../services/preview/hdr-preview-output'
import type {
  ToolAvailability,
  ToolSurface,
} from '../services/surface/derive-tool-availability'
import type {
  FullExportActionReason,
  HqExportActionReason,
  PreviewLookReason,
} from '../services/surface/raw-reason'
import { NO_IMAGE_HISTOGRAM } from '../state/histogram.atoms'
import type { ColorValue } from './color-fields'
import type { CpuPreviewNotice } from './CpuPreviewBanner'
import type { RawRuntimeReadinessState } from './raw-runtime-readiness'
import type { ToneValue } from './tone-fields'

/**
 * The loaded source's previous export was interrupted, so the next export the
 * user starts takes a safer plan. A read-only note: it names no source or
 * dimensions, and nothing about it starts an export or asks for a file.
 */
export type ExportInterruptionNote = { kind: 'interrupted' }

/** The one copy every export surface shows for a note. */
export const EXPORT_INTERRUPTION_NOTE_COPY = {
  interrupted: 'raw.export.interrupted',
} as const satisfies Record<ExportInterruptionNote['kind'], MessageKey>

/**
 * What the workflow hands a tool surface beside the store slices and the
 * tool commands: what each action can do, the export decisions with their
 * reasons, and the facts the surfaces show. Adjustments, the workflow stage
 * and its progress are read from the store (`useRawToolAdjustments`,
 * `useRawToolStatus`, `useRawToolProgress`), and every command from
 * `useRawToolCommands`.
 */
export interface RawWorkflowSurfaceState {
  transform?: RawTransformFeature
  /**
   * What each action can do right now on each surface, from the shared
   * action policy. A surface disables a control from its action here; the
   * commands it calls are the real ones and refuse on their own.
   */
  toolAvailability: Record<ToolSurface, ToolAvailability>
  viewMode: 'processed' | 'original' | 'compare'
  /**
   * The stage can render a RAW / final comparison. False in the CPU preview,
   * which has no split surface; a committed Transform is reported separately.
   */
  compareSupported: boolean
  /** The HQ preview export can start now, as the action policy decides. */
  canPreviewExport: boolean
  /** Why the HQ preview export is refused; unset while it can start. */
  previewExportDisabledReason?: HqExportActionReason
  /** The full-resolution export can start now, as the action policy decides. */
  canExport: boolean
  /** Why the full-resolution export is refused; unset while it can start. */
  disabledReason?: FullExportActionReason
  /**
   * Full-resolution export is blocked by the active look's colour contract,
   * so choosing a contract is the way forward.
   */
  exportBlockedByLookContract: boolean
  /**
   * The frame a full-resolution export will write (Transform included);
   * null or unset while unknown.
   */
  deliveredExportSize: DeliveredExportSize | null
  isProcessing: boolean
  runtimeReadinessState?: RawRuntimeReadinessState
  previewSuspended: boolean
  exportResult: ExportResult | null
  exportShareCapability: ExportShareCapability
  /** Set while the loaded source's previous export was interrupted. */
  interruptionNote: ExportInterruptionNote | null
  hasImage: boolean
  fileName: string
  /** The active look's contract and what its source declares. */
  lookContract: LookContractState | null
  /** What the look page shows of the active look; null without one. */
  lookPage: LookPageState | null
  /** The looks the library keeps. */
  lookLibrary: LookLibraryView
  /**
   * Why the processed preview does not draw the selected look (for example, an
   * unconfirmed LUT contract). Null when the preview draws the selected look.
   */
  previewLookReason: PreviewLookReason | null
  onlineLutSources?: UseOnlineLutSourcesResult
  supportLevel: SupportLevel
  metadata: ImageMetadata | null
  previewFrameEl?: HTMLDivElement | null
  /**
   * Width / height of what the stage is displaying: the Transform result
   * while its overlay is up, otherwise the decoded preview. Null while no
   * decoded preview is held (before decode, or released for export).
   */
  previewAspect: number | null
  /** Set while the CPU preview notice is showing; mobile renders it. */
  cpuPreviewNotice?: CpuPreviewNotice
}

/**
 * The tool commands, the same object for as long as their provider is
 * mounted. Each one decides when it is called, from what the provider last
 * rendered: an edit refuses while the preview is released, and each export
 * runs only where the action policy allows it. A surface reads availability
 * to disable a control, never to choose which command to hold.
 */
export interface RawToolCommands {
  /** Set how much of the look reaches the photo, 0..1. */
  onIntensityChange: (value: number) => void
  onToneChange: (value: Partial<ToneValue>) => void
  onToneReset: () => void
  onColorChange: (value: Partial<ColorValue>) => void
  onColorReset: () => void
  onSelectiveColorChange: (
    band: HSLBandId,
    shift: Partial<HSLBandShift>,
  ) => void
  onSelectiveColorReset: () => void
  /** Resolves once the load settles, applied or not. */
  onLookLoad: (files: File[]) => void | Promise<unknown>
  onLookClear: () => void
  /** Try a contract on the active look; Keep stores it. */
  onLookContractTry: (profile: LUTColorProfile) => void
  /** Store the active look in the library as it stands. */
  onLookKeep: () => void
  /** Make a library look the active look; resolves once the open settles. */
  onLookOpen: (lookSha256: string) => void | Promise<unknown>
  /** Remove a look from the library. */
  onLookRemove: (lookSha256: string) => void
  /** Save a library look as its source and contract file. */
  onLookExport: (lookSha256: string) => void
  /**
   * Compile a kept look for a target, keeping its report; nothing while
   * looks cannot change. Aborting the signal ends the compile.
   */
  onLookCompile: (
    order: CompileOrder,
    signal?: AbortSignal,
  ) => Promise<CompileOutcome> | undefined
  /** Save a compiled artifact and record it in the library. */
  onCompiledTake: (outcome: CompiledOutcome) => void
  /**
   * Write a compiled LUMIX file to a card the user picks; the picker opens
   * in the call, so call it from the click.
   */
  onCompiledCardWrite: (
    outcome: CompiledOutcome,
  ) => Promise<CardWriteOutcome> | undefined
  /**
   * Start an empty recipe as the active look; resolves whether it landed,
   * nothing while looks cannot change.
   */
  onRecipeStart: () => Promise<boolean> | undefined
  /**
   * Try an edit of the active recipe; resolves whether it landed, nothing
   * while looks cannot change.
   */
  onRecipeEdit: (draft: RecipeDraft) => Promise<boolean> | undefined
  /** What the active look receives at a point of the frame on screen, or null. */
  onRecipeSample: (u: number, v: number) => RecipeRgb | null
  /**
   * Verify a file against a kept look; nothing while looks cannot change.
   * Aborting the signal ends the verification.
   */
  onLookVerify: (
    order: VerifyOrder,
    signal?: AbortSignal,
  ) => Promise<VerifyOutcome> | undefined
  onViewModeChange: (mode: 'processed' | 'original' | 'compare') => void
  onCompareSplitChange: (split: number) => void
  onCompareReset: () => void
  /**
   * Starts the full-resolution export. Its one choice, the HDR gain map, is
   * the export option it reads from the store as it starts.
   */
  onExport: () => void
  /** Turn the full-resolution export's HDR gain map on or off. */
  onHdrExportChange: (on: boolean) => void
  /** Choose what the preview shows of the HDR gain map's picture. */
  onHdrPreviewChange: (choice: HdrPreviewChoice) => void
  onPreviewExport: () => void | Promise<void>
  onShareExport: () => void
  onDownloadExport: () => void
  onDownloadExportManifest: () => void
  onCopyExport: () => void
  onReplaceFile: () => void
  onResetSession: () => void
  onPrepareRuntime: () => void
}

/** What the surfaces show of the preview pipeline: its sizes and timing. */
export type RawPreviewStats = Pick<
  PipelineStats,
  'processTime' | 'inputSize' | 'previewSize'
>

export const RawWorkflowContext = createContext<RawWorkflowSurfaceState | null>(
  null,
)
export const RawToolCommandsContext = createContext<RawToolCommands | null>(
  null,
)
/**
 * The preview histogram and the preview stats move with every preview
 * render, so neither travels as a context value. Each context names the
 * store atom its readers subscribe to, and changes only when what the atom
 * derives from does: a new histogram or timing renders what names it,
 * without React searching every surface for a reader. Without a provider
 * there is no photo, so nothing to measure.
 */
export const RawPreviewHistogramContext = createContext<
  Atom<PreviewHistogramState>
>(atom(NO_IMAGE_HISTOGRAM))
export const RawPreviewStatsContext = createContext<
  Atom<RawPreviewStats | null>
>(atom<RawPreviewStats | null>(null))

export function useRawToolCommands(): RawToolCommands {
  const commands = useContext(RawToolCommandsContext)
  if (!commands) {
    throw new Error('RawToolCommandsContext is missing')
  }
  return commands
}

export function useRawWorkflowContext(): RawWorkflowSurfaceState {
  const value = useContext(RawWorkflowContext)
  if (!value) {
    throw new Error('RawWorkflowContext is missing')
  }
  return value
}

export function useRawPreviewHistogram(): PreviewHistogramState {
  return useAtomValue(useContext(RawPreviewHistogramContext), {
    store: jotaiStore,
  })
}

/** Null before the first preview render. */
export function useRawPreviewStats(): RawPreviewStats | null {
  return useAtomValue(useContext(RawPreviewStatsContext), {
    store: jotaiStore,
  })
}
