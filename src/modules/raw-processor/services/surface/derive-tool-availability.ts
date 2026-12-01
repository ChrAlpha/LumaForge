import type { PreviewBackend } from '~/lib/preview/gpu-backend'

import type { ProcessingStatus } from '../../model/workflow'
import type { TransformExportBlock } from '../transform/transform-state'
import type { RawReasonCode } from './raw-reason'

export type ToolSurface = 'desktop' | 'mobile'

/**
 * The actions a tool surface offers, each with its own availability. They
 * are never folded into one compare or edit flag: the CPU preview can show
 * the original without a split, and a released preview locks every edit but
 * keeps Export, the delivered result and Restore.
 */
export type ToolAction =
  /**
   * Tone, color and HSL edits. On mobile it also gates the deck every tool
   * panel sits in, Transform's included.
   */
  | 'edit'
  /** How much of the active look reaches the photo. */
  | 'strength'
  /**
   * Every look action: adding, opening, trying a contract, keeping,
   * removing, exporting or clearing a look, and loading a catalog entry.
   */
  | 'lookChange'
  /** Showing the original in place of the processed photo: a peek or toggle. */
  | 'originalView'
  /** The RAW / final split and its handle. */
  | 'split'
  /** Putting the split back at its centre and the photo at fit. */
  | 'splitReset'
  /** Reaching the export controls at all. */
  | 'exportEntry'
  | 'fullExport'
  | 'hqExport'
  /** Whether the full-resolution export also writes the HDR gain map. */
  | 'hdrExport'
  /** Which HDR preview view the processed photo shows while the map is on. */
  | 'hdrPreview'
  /** Share, download, manifest and copy of the delivered JPEG. */
  | 'delivery'
  /** Bringing the preview back after export released it. */
  | 'restorePreview'
  /** Transform's Upright modes, manual geometry and constrained crop. */
  | 'transformGeometry'
  /** Transform's guide lines and grid over the photo. */
  | 'transformOverlay'
  /** Putting Transform back to neutral. */
  | 'transformReset'

/**
 * Whether an action can run, and the surface reason when it cannot. A null
 * reason on a refused action means the surface policy has nothing to add:
 * the workflow names its own reason (an export it cannot reproduce, an HQ
 * preview not rendered yet), or there is simply nothing to act on.
 */
export type ActionAvailability =
  | { available: true; reason: null }
  | { available: false; reason: RawReasonCode | null }

export type ToolAvailability = Record<ToolAction, ActionAvailability>

/**
 * What the Transform preview observes of the frame it works on. When it
 * captures is the preview's own business; these are only the facts its
 * commands depend on.
 */
export interface TransformPreviewObservation {
  /**
   * A frame of this RAW can be captured now: the decoded photo is present,
   * the preview is not released, and the executor holds a frame to read
   * back (the CPU stage's current frame, or the WebGPU pipeline).
   */
  canCapture: boolean
  /** The Transform worker holds an analysed frame to answer geometry on. */
  workerReady: boolean
  /** The last frame could not be captured, analysed or kept. */
  captureFailed: boolean
  /** The preview shows an answer on a frame of the photo as it now looks. */
  current: boolean
}

export interface ToolAvailabilityInput {
  surface: ToolSurface
  /** A source with something on screen to edit. */
  hasImage: boolean
  status: ProcessingStatus
  executor: PreviewBackend
  /** Export holds the decoded preview released. */
  previewSuspended: boolean
  /** A committed Transform the preview shows. */
  transformActive: boolean
  /**
   * The Transform overlay covers the photo: a committed Transform, or its
   * guides over the processed view.
   */
  transformOverlayShown: boolean
  /** Why full resolution cannot reproduce the Transform asked for yet. */
  transformExportBlock: TransformExportBlock | null
  /** A look is active, whether or not its contract resolves. */
  hasActiveLook: boolean
  /** The active look's contract resolves, so it draws and has a strength. */
  hasAppliedLook: boolean
  /** The workflow's own full-resolution readiness, before Transform. */
  canExport: boolean
  /** The workflow's only full-resolution block is the look's colour contract. */
  lookContractBlocksExport: boolean
  /** The workflow's own HQ preview readiness, before Transform. */
  canPreviewExport: boolean
  hasExportResult: boolean
  /** The Transform preview, where the surface has a Transform tool. */
  transformPreview?: TransformPreviewObservation | null
}

const AVAILABLE: ActionAvailability = { available: true, reason: null }

function refused(reason: RawReasonCode | null): ActionAvailability {
  return { available: false, reason }
}

function fromReason(reason: RawReasonCode | null | undefined) {
  return reason ? refused(reason) : AVAILABLE
}

function busyReason(status: ProcessingStatus): RawReasonCode | null {
  switch (status) {
    case 'warming': {
      return 'runtime-warming'
    }
    case 'loading': {
      return 'source-loading'
    }
    case 'decoding': {
      return 'preview-decoding'
    }
    case 'processing': {
      return 'look-processing'
    }
    case 'exporting': {
      return 'export-running'
    }
    default: {
      return null
    }
  }
}

/**
 * Transform waits out the stages that replace the photo its frame is read
 * from, but keeps its controls while the runtime warms or the look
 * reprocesses: the frame follows the colour on its own.
 */
function transformLockReason(status: ProcessingStatus): RawReasonCode | null {
  return status === 'loading' || status === 'decoding' || status === 'exporting'
    ? busyReason(status)
    : null
}

const TRANSFORM_EXPORT_REASON: Record<TransformExportBlock, RawReasonCode> = {
  pending: 'transform-pending',
  invalid: 'transform-invalid',
  unavailable: 'transform-unavailable',
}

/**
 * What each tool surface action can do right now, from the facts the tool
 * provider already holds. Pure: it reads no React state, router, i18n or
 * runtime, and its reasons are codes, never sentences.
 *
 * The two surfaces differ while the pipeline decodes or processes a photo.
 * Desktop keeps its controls and locks them only for an export; mobile
 * hands the stage over to the progress handoff and waits for any busy stage.
 * Before a source both surfaces change the look, set its strength and
 * compare it on the reference scene. Transform's actions follow its own
 * frame on both surfaces alike; on mobile the deck that holds the Transform
 * panel is still reached only where `edit` is available, so it stays out of
 * reach while the runtime warms or the look reprocesses.
 */
export function deriveToolAvailability(
  input: ToolAvailabilityInput,
): ToolAvailability {
  const {
    surface,
    hasImage,
    status,
    previewSuspended,
    transformActive,
    transformExportBlock,
    transformPreview,
  } = input
  const busy = busyReason(status)
  const exporting = status === 'exporting'
  const cpu = input.executor === 'cpu'
  const mobile = surface === 'mobile'
  // Desktop locks its controls only for an export; mobile for any busy stage
  // of a photo. Before a source there is no photo to process, so a phone
  // locks only for an export too.
  const editLock = mobile && hasImage ? busy : exporting ? busy : null

  const edit = fromReason(
    !hasImage ? 'no-source' : previewSuspended ? 'preview-released' : editLock,
  )
  const lookChange = fromReason(
    previewSuspended ? 'preview-released' : editLock,
  )
  // What keeps the look from drawing: none is active, or its contract does
  // not resolve.
  const lookReason = input.hasAppliedLook
    ? null
    : input.hasActiveLook
      ? 'look-contract'
      : 'no-look'
  // Strength goes with the look, not the photo: before a source the stage
  // draws the look on the reference frame at this strength.
  const strength = lookChange.available ? fromReason(lookReason) : lookChange

  // A committed Transform shows the processed photo alone, so neither the
  // original nor the split has anything to compare it with. Before a source
  // the reference scene compares the look with the frame without it, so
  // both wait for a look that draws.
  const originalView = fromReason(
    !hasImage
      ? (editLock ?? lookReason)
      : previewSuspended
        ? 'preview-released'
        : mobile && busy
          ? busy
          : transformActive
            ? 'transform-compare'
            : null,
  )
  // The CPU preview has no split surface. Before a source the stage draws
  // the reference render's compare, whose split is its own on either
  // executor, and a released preview without a photo has no handoff to
  // replace it.
  const split = fromReason(
    !hasImage
      ? (editLock ?? lookReason)
      : previewSuspended
        ? 'preview-released'
        : (mobile || exporting) && busy
          ? busy
          : transformActive
            ? 'transform-compare'
            : cpu
              ? 'cpu-preview'
              : null,
  )
  // The reset puts back the split there is: the photo's, or before a source
  // the reference render's.
  const splitReset = split

  // Desktop keeps its export block on screen; mobile reaches export only
  // through the topbar action, which waits for a stage that is not export.
  const exportEntry = fromReason(
    !mobile ? null : !hasImage ? 'no-source' : exporting ? null : busy,
  )
  // Transform names the block only where the workflow has nothing earlier
  // to say: an export that could otherwise run, or one held by the contract.
  // Before any source, a refusal says so: the workflow's own reason reads
  // as a source on its way.
  const fullExport = !exportEntry.available
    ? exportEntry
    : busy
      ? refused(busy)
      : transformExportBlock &&
          (input.canExport || input.lookContractBlocksExport)
        ? refused(TRANSFORM_EXPORT_REASON[transformExportBlock])
        : input.canExport
          ? AVAILABLE
          : refused(hasImage ? null : 'no-source')
  // The HQ preview never applies Transform.
  const hqExport = !exportEntry.available
    ? exportEntry
    : busy
      ? refused(busy)
      : transformActive || transformExportBlock
        ? refused('transform-hq-export')
        : input.canPreviewExport
          ? AVAILABLE
          : refused(hasImage ? null : 'no-source')
  // The option holds still while an export runs, so the running export
  // and the option on screen agree.
  const hdrExport = !exportEntry.available
    ? exportEntry
    : exporting
      ? refused(busy)
      : AVAILABLE
  // The HDR preview views redraw the processed photo, so they wait for one
  // on screen that no Transform overlay covers, and hold still while an
  // export runs.
  const hdrPreview = !exportEntry.available
    ? exportEntry
    : fromReason(
        !hasImage
          ? 'no-source'
          : exporting
            ? busy
            : previewSuspended
              ? 'preview-released'
              : input.transformOverlayShown
                ? 'transform-hdr-preview'
                : null,
      )
  const delivery = !exportEntry.available
    ? exportEntry
    : input.hasExportResult
      ? AVAILABLE
      : refused(null)
  const restorePreview = !previewSuspended
    ? refused(null)
    : !hasImage
      ? refused('no-source')
      : fromReason(busy)

  // Transform answers geometry on a frame of the photo, so its controls
  // wait for one the worker holds. Reset only clears the intent, and stays
  // open when the frame failed. The guides draw over the current answer.
  const transformLock = previewSuspended
    ? 'preview-released'
    : transformLockReason(status)
  const frameReason =
    !transformPreview ||
    !transformPreview.canCapture ||
    transformPreview.captureFailed
      ? 'transform-unavailable'
      : null
  const transformGeometry = !transformPreview
    ? refused(null)
    : fromReason(
        !hasImage
          ? 'no-source'
          : (transformLock ??
              frameReason ??
              (transformPreview.workerReady ? null : 'transform-pending')),
      )
  const transformOverlay = !transformPreview
    ? refused(null)
    : fromReason(
        !hasImage
          ? 'no-source'
          : (transformLock ??
              (transformPreview.current
                ? null
                : (frameReason ?? 'transform-pending'))),
      )
  const transformReset = !transformPreview
    ? refused(null)
    : fromReason(transformLock)

  return {
    edit,
    strength,
    lookChange,
    originalView,
    split,
    splitReset,
    exportEntry,
    fullExport,
    hqExport,
    hdrExport,
    hdrPreview,
    delivery,
    restorePreview,
    transformGeometry,
    transformOverlay,
    transformReset,
  }
}
