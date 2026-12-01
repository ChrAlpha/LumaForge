import type { RawTransformFeature } from '../hooks/useRawTransformFeature'
import type { LookPageState } from '../services/look/active-look'
import type {
  ToolAvailability,
  ToolSurface,
} from '../services/surface/derive-tool-availability'
import { deriveToolAvailability } from '../services/surface/derive-tool-availability'

/**
 * The facts a surface test states as flat props. A busy stage reads as
 * processing, or exporting while an export runs.
 */
interface SurfaceFacts {
  hasImage?: boolean
  isProcessing?: boolean
  isExporting?: boolean
  previewSuspended?: boolean
  /** False for the CPU preview, which has no split surface. */
  compareSupported?: boolean
  transform?: Pick<RawTransformFeature, 'active' | 'exportBlock'> &
    Partial<Pick<RawTransformFeature, 'showOverlay'>>
  hasActiveLook?: boolean
  hasAppliedLook?: boolean
  canExport?: boolean
  canPreviewExport?: boolean
  hasExportResult?: boolean
}

function availabilityFor(
  surface: ToolSurface,
  facts: SurfaceFacts,
): ToolAvailability {
  return deriveToolAvailability({
    surface,
    hasImage: facts.hasImage === true,
    status: facts.isExporting
      ? 'exporting'
      : facts.isProcessing
        ? 'processing'
        : 'ready',
    executor: facts.compareSupported === false ? 'cpu' : 'webgpu',
    previewSuspended: facts.previewSuspended === true,
    transformActive: facts.transform?.active === true,
    transformOverlayShown: facts.transform?.showOverlay === true,
    transformExportBlock: facts.transform?.exportBlock ?? null,
    hasActiveLook: facts.hasActiveLook === true,
    hasAppliedLook: facts.hasAppliedLook === true,
    canExport: facts.canExport === true,
    lookContractBlocksExport: false,
    canPreviewExport: facts.canPreviewExport === true,
    hasExportResult: facts.hasExportResult === true,
  })
}

/** The provider's availability for a tool surface rendered from flat props. */
export function toolAvailabilityFixture(props: {
  hasImage?: boolean
  isProcessing?: boolean
  isExporting?: boolean
  previewSuspended?: boolean
  compareSupported?: boolean
  transform?: Pick<RawTransformFeature, 'active' | 'exportBlock'> &
    Partial<Pick<RawTransformFeature, 'showOverlay'>>
  lookTitle?: string | null
  lookPage?: LookPageState | null
  canExport?: boolean
  canPreviewExport?: boolean
  exportResult?: unknown
}): Record<ToolSurface, ToolAvailability> {
  const facts: SurfaceFacts = {
    ...props,
    hasActiveLook: Boolean(props.lookTitle) || props.lookPage != null,
    hasAppliedLook:
      Boolean(props.lookTitle) || props.lookPage?.lookSha256 != null,
    hasExportResult: props.exportResult != null,
  }
  return {
    desktop: availabilityFor('desktop', facts),
    mobile: availabilityFor('mobile', facts),
  }
}

/** The mobile availability for the mobile chrome rendered from flat props. */
export function mobileAvailabilityFixture(props: {
  hasImage?: boolean
  isProcessing?: boolean
  isExporting?: boolean
  previewSuspended?: boolean
  compareSupported?: boolean
  transform?: Pick<RawTransformFeature, 'active' | 'exportBlock'> &
    Partial<Pick<RawTransformFeature, 'showOverlay'>>
  look?: { page: LookPageState | null }
  canExport?: boolean
  exportResultKind?: unknown
}): ToolAvailability {
  return availabilityFor('mobile', {
    ...props,
    hasActiveLook: props.look?.page != null,
    hasAppliedLook: props.look?.page?.lookSha256 != null,
    hasExportResult: props.exportResultKind != null,
  })
}
