import type { NormalizedSelectiveColorBands } from '@lumaforge/luma-color-runtime'

import type { DeliveredExportSize } from '../../services/export/export-readiness'
import type { PreviewLookReason } from '../../services/surface/raw-reason'
import type { ColorValue } from '../color-fields'
import type { ToneValue } from '../tone-fields'
import { countAdjustments } from './adjustment-count'

/**
 * The JPEG export can write right now: the full-resolution export when it
 * can run, else the bounded HQ preview when that can, else nothing. The
 * full-resolution recap is never shown for a session that cannot write it.
 */
export type MobileExportOutput = 'full-resolution' | 'hq-preview' | null

export function getAvailableExportOutput(input: {
  canExport: boolean
  canPreviewExport: boolean
}): MobileExportOutput {
  if (input.canExport) return 'full-resolution'
  if (input.canPreviewExport) return 'hq-preview'
  return null
}

/** What the export panel says it will write, read from state only. */
export interface MobileExportRecap {
  output: MobileExportOutput
  /**
   * The full-resolution size; null while it is not known or when the
   * full-resolution export cannot run.
   */
  size: DeliveredExportSize | null
  /**
   * Null when no LUT is applied, or when the preview leaves the applied LUT
   * out: neither export writes a look the preview drops. `percent` is the
   * strength the export writes, rounded to the whole percent the Strength
   * row sets; 0 is Off.
   */
  look: { name: string; percent: number } | null
  /** Tone, colour, and HSL fields away from neutral. */
  adjustments: number
  transformApplied: boolean
}

export function buildMobileExportRecap(input: {
  canExport: boolean
  canPreviewExport: boolean
  deliveredSize: DeliveredExportSize | null | undefined
  lookTitle: string | null | undefined
  /** How much of the look reaches the photo, 0..1. */
  intensity: number
  tone: ToneValue
  color: ColorValue
  selectiveColor: NormalizedSelectiveColorBands | undefined
  transformApplied: boolean
  /** Why the preview does not draw the selected look; null when it does. */
  previewLookReason: PreviewLookReason | null | undefined
}): MobileExportRecap {
  const output = getAvailableExportOutput(input)
  return {
    output,
    size: output === 'full-resolution' ? (input.deliveredSize ?? null) : null,
    look:
      input.lookTitle && !input.previewLookReason
        ? {
            name: input.lookTitle,
            percent: Math.round(input.intensity * 100),
          }
        : null,
    adjustments: countAdjustments(input),
    transformApplied: input.transformApplied,
  }
}
