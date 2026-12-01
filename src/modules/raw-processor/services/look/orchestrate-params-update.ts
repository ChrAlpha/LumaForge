import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import {
  normalizeColorBalanceParams,
  normalizeLookIntensity,
  normalizeSaturationParams,
  normalizeToneParams,
} from '@lumaforge/luma-color-runtime'

import type { ImageSession } from '../../model/session'
import { clampCompareSplit } from '../compare/compare-split'
import {
  applyCompareSplitToSession,
  applyPreviewViewportToSession,
} from '../compare/view-session-state'
import { changesRenderGraphParams } from '../export/export-state'
import type { PreviewViewport } from '../preview/preview-viewport'
import { DEFAULT_LOOK_INTENSITY } from './look-strength'

export function computeCompareSplitChange(
  session: ImageSession | null,
  split: number,
): { session: ImageSession | null; nextSplit: number } {
  const nextSplit = clampCompareSplit(split)
  const nextSession = session
    ? applyCompareSplitToSession(session, nextSplit)
    : null

  return { session: nextSession, nextSplit }
}

export function computeViewportChange(
  session: ImageSession | null,
  viewport: PreviewViewport,
): ImageSession | null {
  if (!session) {
    return null
  }

  return applyPreviewViewportToSession(session, viewport)
}

/**
 * Sets how much of the look reaches the photo. The amount is continuous
 * (0..1) and lands in the color intent exactly, so the export manifest
 * records what the preview showed. An unchanged amount returns the intent
 * itself.
 */
export function computeIntensityChange(
  prevParams: ColorGraphIntent,
  value: number,
): { params: ColorGraphIntent; shouldInvalidateExportGraph: boolean } {
  const intensity = normalizeLookIntensity(value, DEFAULT_LOOK_INTENSITY)
  const shouldInvalidateExportGraph = prevParams.intensity !== intensity

  return {
    params: shouldInvalidateExportGraph
      ? { ...prevParams, intensity }
      : prevParams,
    shouldInvalidateExportGraph,
  }
}

export function computeToneParams(
  prevParams: ColorGraphIntent,
  toneParams: Partial<
    Pick<
      ColorGraphIntent,
      | 'userExposureEv'
      | 'userContrast'
      | 'userHighlights'
      | 'userShadows'
      | 'userWhites'
      | 'userBlacks'
    >
  >,
): { params: ColorGraphIntent; shouldClearExportResult: boolean } {
  const normalized = normalizeToneParams({
    userExposureEv: toneParams.userExposureEv ?? prevParams.userExposureEv,
    userContrast: toneParams.userContrast ?? prevParams.userContrast,
    userHighlights: toneParams.userHighlights ?? prevParams.userHighlights,
    userShadows: toneParams.userShadows ?? prevParams.userShadows,
    userWhites: toneParams.userWhites ?? prevParams.userWhites,
    userBlacks: toneParams.userBlacks ?? prevParams.userBlacks,
  })

  const shouldClearExportResult = changesRenderGraphParams(
    prevParams,
    normalized,
  )

  return {
    params: { ...prevParams, ...normalized },
    shouldClearExportResult,
  }
}

export function computeColorParams(
  prevParams: ColorGraphIntent,
  colorParams: Partial<
    Pick<
      ColorGraphIntent,
      'userTemperature' | 'userTint' | 'userSaturation' | 'userVibrance'
    >
  >,
): { params: ColorGraphIntent; shouldClearExportResult: boolean } {
  const normalizedBalance = normalizeColorBalanceParams({
    userTemperature: colorParams.userTemperature ?? prevParams.userTemperature,
    userTint: colorParams.userTint ?? prevParams.userTint,
  })
  const normalizedSat = normalizeSaturationParams({
    userSaturation: colorParams.userSaturation ?? prevParams.userSaturation,
    userVibrance: colorParams.userVibrance ?? prevParams.userVibrance,
  })

  const merged = { ...normalizedBalance, ...normalizedSat }
  const shouldClearExportResult = changesRenderGraphParams(prevParams, merged)

  return {
    params: { ...prevParams, ...merged },
    shouldClearExportResult,
  }
}
