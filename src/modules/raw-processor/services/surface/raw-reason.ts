import type { MessageKey, Translate } from '~/lib/i18n'

import type { ActiveLook } from '../../model/active-look'
import type {
  ExportCopyCapability,
  ExportCopyReasonCode,
  ExportShareReasonCode,
  FullResExportDetailReasonCode,
  FullResExportReason,
  FullResExportReasonCode,
  HqPreviewExportReasonCode,
} from '../../model/export-result'
import type { SupportLevel } from '../../model/session'

/** Each surface reason reads as the copy the surfaces already show for it. */
export const RAW_REASON_COPY = {
  'no-source': 'raw.preview.noImage',
  'runtime-warming': 'raw.progress.warming',
  'source-loading': 'raw.progress.loading',
  'preview-decoding': 'raw.progress.decoding',
  'look-processing': 'raw.progress.processing',
  'export-running': 'raw.progress.exporting',
  'preview-released': 'raw.progress.previewReleased',
  'cpu-preview': 'raw.preview.cpuDegraded.banner',
  'transform-compare': 'raw.mobile.compare.unavailable',
  'transform-pending': 'raw.transform.preparing',
  'transform-invalid': 'transform.error.transform',
  'transform-unavailable': 'raw.transform.unavailable',
  'transform-hq-export': 'raw.transform.hqExportReason',
  'transform-hdr-preview': 'raw.transform.hdrPreviewUnavailable',
  'no-look': 'raw.strength.noLook',
  'look-contract': 'raw.strength.lookContract',
} as const satisfies Record<string, MessageKey>

/**
 * Why a surface refuses an action: a fact of the surface policy, not of the
 * workflow. A workflow refusal (an export that cannot be reproduced, an HQ
 * preview not rendered yet) carries its own export reason, with its copy
 * below.
 */
export type RawReasonCode = keyof typeof RAW_REASON_COPY

/**
 * What strength says when it is off for want of a look it can act on: none
 * is active, or the active one waits for a contract. Null for any other
 * refusal, which the surface states where it shows the busy stage.
 */
export function strengthLookReason(
  reason: RawReasonCode | null,
): MessageKey | null {
  return reason === 'no-look' || reason === 'look-contract'
    ? RAW_REASON_COPY[reason]
    : null
}

/**
 * Why the processed preview does not draw the look as selected. The neutral
 * original is a view, not a look the preview leaves out, so it has no copy.
 */
export type PreviewLookReason =
  | 'lut-input-unconfirmed'
  | 'lut-output-unsupported'
  | 'lut-output-range-unknown'
  | 'lut-output-profile-missing'
  | 'lut-output-transfer-linear'
  | 'lut-contract-refused'

export function resolvePreviewLookReason(
  activeLook: ActiveLook | null,
): PreviewLookReason | null {
  if (!activeLook) return null
  const { state } = activeLook
  if (state.kind === 'look') return null
  if (state.kind === 'unconfirmed')
    return activeLook.declared.kind === 'unsupported-output'
      ? 'lut-output-unsupported'
      : 'lut-input-unconfirmed'
  const [issue] = state.refusal.issues ?? []
  switch (typeof issue === 'object' ? issue.code : undefined) {
    case 'output-profile-missing':
      return 'lut-output-profile-missing'
    case 'output-range-unknown':
      return 'lut-output-range-unknown'
    case 'output-transfer-linear':
      return 'lut-output-transfer-linear'
    default:
      return 'lut-contract-refused'
  }
}

export const PREVIEW_LOOK_REASON_COPY: Record<PreviewLookReason, MessageKey> = {
  'lut-input-unconfirmed': 'raw.previewLook.lutInputUnconfirmed',
  'lut-output-unsupported': 'raw.previewLook.lutOutputUnsupported',
  'lut-output-range-unknown': 'raw.previewLook.lutOutputRangeUnknown',
  'lut-output-profile-missing': 'raw.previewLook.lutOutputProfileMissing',
  'lut-output-transfer-linear': 'raw.previewLook.lutOutputTransferLinear',
  'lut-contract-refused': 'raw.previewLook.lutContractRefused',
}

export function previewLookReasonMessageKey(
  reason: PreviewLookReason,
): MessageKey {
  return PREVIEW_LOOK_REASON_COPY[reason]
}

/**
 * The side of the LUT contract a new choice fixes, or null when choosing a
 * contract cannot bring the look back (for example, the LUT is not loaded).
 */
export function previewLookReasonContractSide(
  reason: PreviewLookReason | null | undefined,
): 'input' | 'output' | null {
  switch (reason) {
    case 'lut-input-unconfirmed':
    case 'lut-contract-refused': {
      return 'input'
    }
    case 'lut-output-unsupported':
    case 'lut-output-range-unknown':
    case 'lut-output-profile-missing':
    case 'lut-output-transfer-linear': {
      return 'output'
    }
    default: {
      return null
    }
  }
}

/**
 * The copy of each full-resolution export refusal. A refusal with diagnostic
 * text has no copy of its own: the text is shown as it came.
 */
export const FULL_RES_EXPORT_REASON_COPY = {
  'input-changed': 'raw.export.toast.staleDelivery',
  'source-loading': 'raw.exportSourceLoading',
  'export-running': 'raw.export.reason.running',
  'quick-preview-pending': 'raw.export.reason.quickPreviewPending',
  'capability-unchecked': 'raw.export.reason.capabilityUnchecked',
  'capability-probing': 'raw.export.reason.capabilityProbing',
  'lut-input-unconfirmed': 'raw.export.reason.lutInputUnconfirmed',
  'lut-output-unsupported': 'raw.export.reason.lutOutputUnsupported',
  'look-unsupported': 'raw.export.reason.lookUnsupported',
  'hdr-log-output-role': 'raw.export.reason.hdrLogOutputRole',
  'hdr-look-unsupported': 'raw.export.reason.hdrLookUnsupported',
  'geometry-unplannable': 'raw.export.reason.geometryUnplannable',
  'exposure-pending': 'raw.export.reason.exposurePending',
  'cannot-safely-complete': 'raw.export.reason.cannotSafelyComplete',
  'transform-pending': 'raw.export.reason.transformPending',
  'transform-invalid': 'raw.export.reason.transformInvalid',
  'transform-unavailable': 'raw.export.reason.transformUnavailable',
} as const satisfies Record<
  Exclude<FullResExportReasonCode, FullResExportDetailReasonCode>,
  MessageKey
>

export function fullResExportReasonText(
  reason: FullResExportReason,
  t: Translate,
): string {
  return 'detail' in reason
    ? reason.detail
    : t(FULL_RES_EXPORT_REASON_COPY[reason.code])
}

export const HQ_PREVIEW_EXPORT_REASON_COPY = {
  'transform-held': 'raw.transform.hqExportReason',
  'no-source': 'raw.export.previewLoadRequired',
  'preview-released': 'raw.export.previewRestoreRequired',
  'look-dropped': 'raw.export.previewLookUnavailable',
  'hq-preview-pending': 'raw.export.previewSourceLoading',
  'not-ready': 'raw.export.previewUnavailable',
} as const satisfies Record<HqPreviewExportReasonCode, MessageKey>

/** The Copy action's label for each mode that copies an image. */
export const EXPORT_COPY_LABEL_COPY = {
  'full-resolution': 'raw.export.copyFull',
  'hq-preview': 'raw.export.copyHqPreview',
  'preview-size': 'raw.export.copyPreview',
} as const satisfies Record<
  Exclude<ExportCopyCapability['mode'], 'unavailable'>,
  MessageKey
>

export const EXPORT_COPY_REASON_COPY = {
  'clipboard-unsupported': 'raw.export.copyUnsupported',
  'full-resolution-copy-unsupported': 'raw.export.copyPreviewReason',
  'hq-preview-copy-unsupported': 'raw.export.copyHqPreviewReason',
  'preview-copy-not-ready': 'raw.export.copyPreviewNotReady',
} as const satisfies Record<ExportCopyReasonCode, MessageKey>

export const EXPORT_SHARE_REASON_COPY = {
  'no-result': 'raw.export.shareNoResult',
  'share-unsupported': 'raw.export.shareUnsupported',
} as const satisfies Record<ExportShareReasonCode, MessageKey>

/**
 * Why an export panel's action is refused: the surface policy's reason when
 * it names one (a Transform block, a busy stage), otherwise the workflow's
 * own refusal. Every export panel states it through the same copy.
 */
export type ExportActionReason<WorkflowReason> =
  | { source: 'surface'; code: RawReasonCode }
  | { source: 'workflow'; reason: WorkflowReason }

export type FullExportActionReason = ExportActionReason<FullResExportReason>

export type HqExportActionReason = ExportActionReason<HqPreviewExportReasonCode>

export function fullExportActionReasonText(
  reason: FullExportActionReason,
  t: Translate,
): string {
  return reason.source === 'surface'
    ? t(RAW_REASON_COPY[reason.code])
    : fullResExportReasonText(reason.reason, t)
}

export function hqExportActionReasonText(
  reason: HqExportActionReason,
  t: Translate,
): string {
  return reason.source === 'surface'
    ? t(RAW_REASON_COPY[reason.code])
    : t(HQ_PREVIEW_EXPORT_REASON_COPY[reason.reason])
}

/** The Copy action's label: its mode's, or the bare verb when none copies. */
export function exportCopyActionLabel(
  capability: ExportCopyCapability | undefined,
  t: Translate,
): string {
  return !capability || capability.mode === 'unavailable'
    ? t('raw.export.copy')
    : t(EXPORT_COPY_LABEL_COPY[capability.mode])
}

/** An unsupported file stays unsupported; nothing in the app certifies one. */
export function supportLevelMessageKey(level: SupportLevel): MessageKey {
  return level === 'unsupported'
    ? 'raw.support.unsupported'
    : 'raw.support.experimental'
}
