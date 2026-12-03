import type {
  ColorGraphIntent,
  HSLBandId,
  HSLBandShift,
  Look,
  LUTColorProfile,
  RecipeRgb,
} from '@lumaforge/luma-color-runtime'
import type { RefObject } from 'react'

import type { DecodedPreviewFrame } from '~/lib/preview/preview-frame'
import type { PreviewViewMode } from '~/lib/preview/preview-view'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'
import type { DecodedImage, ImageMetadata } from '~/lib/raw/decoder'
import type { RawRuntimeHost } from '~/lib/raw/raw-runtime-host'
import type {
  PipelineStats,
  RawProcessingPipeline,
} from '~/lib/webgpu/raw-processing-pipeline'

import type { ColorValue } from '../components/color-fields'
import type { ToneValue } from '../components/tone-fields'
import type { ActiveLook } from '../model/active-look'
import type {
  ExportResult,
  ExportShareCapability,
  FullResExportReason,
  HqPreviewExportReasonCode,
} from '../model/export-result'
import type {
  DisplaySource,
  SupportLevel,
  TransformState,
} from '../model/session'
import type { ProcessingStatus } from '../model/workflow'
import type { OriginalReferenceSnapshot } from '../services/compare/original-reference-snapshot'
import type { DeliveredExportSize } from '../services/export/export-readiness'
import type {
  CardWriteOutcome,
  CompiledOutcome,
  CompileOrder,
  CompileOutcome,
} from '../services/look/compile-look'
import type { LookLoadOutcome } from '../services/look/orchestrate-look-load'
import type { RecipeDraft } from '../services/look/recipe-draft'
import type {
  VerifyOrder,
  VerifyOutcome,
} from '../services/look/verify-look-file'
import type { PipelineFacts } from '../services/preview/pipeline-stats'
import type { PreviewViewport } from '../services/preview/preview-viewport'
import type { TransformEvent } from '../services/transform/transform-state'
import type { PreviewPipelineHandle } from './preview/usePreviewPipelineLifecycle'
import type { LookLibraryView } from './stages/look/useLookLibraryView'

export interface UseRawWorkflowReturn {
  /**
   * The loaded source's Transform intent and the answers accepted for it;
   * null without a source. `dispatch` applies one event to that source's
   * state, and an event raised for any other source changes nothing.
   */
  transform: {
    state: TransformState | null
    dispatch: (event: TransformEvent) => void
  }
  /**
   * The color the photo renders with: the user's color and the strength of
   * the active look. View state is never part of it; it is published as
   * `viewMode` and `compareSplit`.
   */
  params: ColorGraphIntent
  loadedImage: { file: File | null; metadata: ImageMetadata | null }
  decodedImageRef: RefObject<DecodedImage | null>
  /**
   * The accepted descriptor of the frame `decodedImageRef` holds, minted once
   * when the frame was accepted; null while no decoded frame is live
   * (before a decode, after release, and while the preview is evacuated).
   */
  decodedFrame: DecodedPreviewFrame | null
  status: ProcessingStatus
  error: string | null
  progress: number
  /**
   * The active look's owned copy while its contract resolves, as the preview
   * draws it. A new load or contract choice is a new copy, so its identity
   * names the look.
   */
  lutData: Look | null
  /** The preview pipeline's facts, without its frame timings. */
  previewFacts: PipelineFacts | null
  hasImage: boolean
  canExport: boolean
  /** Why a full-resolution export cannot start; unset while it can. */
  exportRefusal?: FullResExportReason
  /**
   * The frame a full-resolution export will write (Transform included);
   * null while unknown.
   */
  deliveredExportSize?: DeliveredExportSize | null
  canPreviewExport: boolean
  /** Why an HQ preview export cannot start, when the workflow names it. */
  previewExportRefusal?: HqPreviewExportReasonCode
  exportResult: ExportResult | null
  exportShareCapability: ExportShareCapability
  /**
   * Whether the loaded source's previous export was interrupted. The next
   * explicit export uses a safer plan for it; nothing starts one on its own.
   */
  exportInterrupted: boolean
  /** The look the photo is shown and exported with, whatever its state. */
  activeLook: ActiveLook | null
  viewMode: PreviewViewMode
  /** Frame-anchored compare split in 0..1. */
  compareSplit: number
  previewViewport: PreviewViewport
  sourceFileName: string
  supportLevel: SupportLevel
  progressRecoveryHint?: string
  embeddedPreviewUrl: string | null
  displaySource: DisplaySource
  originalReferenceSnapshot: OriginalReferenceSnapshot | null
  originalReferenceFallbackReason: string | null
  dualGpuAllowed: boolean
  previewSuspended: boolean
  loadFile: (file: File) => Promise<void>
  loadLook: (file: File) => Promise<LookLoadOutcome>
  loadOnlineEntry: (
    entry: ResolvedOnlineLUTEntry,
    options?: {
      signal?: AbortSignal
      onProgress?: (receivedBytes: number, totalBytes?: number) => void
    },
  ) => Promise<LookLoadOutcome>
  /** Try a contract on the active look; Keep stores it. */
  tryLookContract: (profile: LUTColorProfile | string) => void
  /** Store the active look in the library as it stands. */
  keepLook: () => void
  /** Make a look the library keeps the active look. */
  openLook: (lookSha256: string) => Promise<LookLoadOutcome>
  /** Remove a look from the library; an active look stays as a candidate. */
  removeLook: (lookSha256: string) => Promise<boolean>
  /** Save a library look as its source and contract file. */
  exportLook: (lookSha256: string) => Promise<void>
  /** Compile a kept look for a target on a worker of its own, keeping its report. */
  compileLook: (
    order: CompileOrder,
    signal?: AbortSignal,
  ) => Promise<CompileOutcome>
  /** Save a compiled artifact and record it in the library. */
  takeCompiled: (outcome: CompiledOutcome) => Promise<void>
  /**
   * Write a compiled LUMIX file to the root of a card the user picks, under
   * a name the library claims for it, and record it as taken.
   */
  writeCompiledToCard: (outcome: CompiledOutcome) => Promise<CardWriteOutcome>
  /** Start an empty recipe as the active look, at full strength; resolves whether it landed. */
  startRecipe: () => Promise<boolean>
  /** Try an edit of the active recipe; resolves whether it landed. */
  editRecipe: (draft: RecipeDraft) => Promise<boolean>
  /**
   * What the active look receives at a point of the decoded frame (`u`, `v`
   * in [0, 1] across and down it); null without a frame or a resolved look.
   */
  sampleLookInputAt: (u: number, v: number) => RecipeRgb | null
  /** Verify a file against a kept look on a worker of its own; nothing is stored. */
  verifyFile: (
    order: VerifyOrder,
    signal?: AbortSignal,
  ) => Promise<VerifyOutcome>
  /** The looks the library keeps, as the page lists them. */
  lookLibrary: LookLibraryView
  /** Set how much of the look reaches the photo, 0..1. */
  setIntensity: (value: number) => void
  setViewMode: (mode: PreviewViewMode) => void
  setCompareSplit: (split: number) => void
  /**
   * Put the split back at its centre and the photo at fit in one write, or
   * change nothing when the split is refused.
   */
  resetCompareView: () => void
  setPreviewViewport: (viewport: PreviewViewport) => void
  clearLook: () => void
  setToneParams: (params: Partial<ToneValue>) => void
  resetTone: () => void
  setColorParams: (params: Partial<ColorValue>) => void
  resetColor: () => void
  setSelectiveColorBand: (band: HSLBandId, shift: Partial<HSLBandShift>) => void
  resetSelectiveColor: () => void
  /** Starts the explicit full-resolution export; it takes no choices. */
  exportImage: () => Promise<void>
  exportPreviewImage: () => Promise<void>
  downloadExportResult: () => Promise<void>
  downloadExportManifest: () => Promise<void>
  shareExportResult: () => Promise<void>
  copyExportResult: () => Promise<void>
  restorePreviewAfterExport: () => Promise<void>
  requestOriginalReferenceFallback: () => void
  /** Receives the handle the original GPU layer's owner publishes. */
  setOriginalPreviewPipeline: (handle: PreviewPipelineHandle | null) => void
  reset: () => void
  dismissError: () => void
  updateStats: (stats: PipelineStats) => void
  pipelineRef: RefObject<RawProcessingPipeline | null>
  /** The workflow's RAW host; stable for the life of the workflow. */
  rawRuntimeHost: RawRuntimeHost
}
