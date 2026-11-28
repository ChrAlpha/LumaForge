import { describeContractInput } from '@lumaforge/luma-color-runtime'

import type { LoadedLUT } from '~/lib/lut/profile-resolution'

import type { LUTContractSelectionState } from '../../model/session'

/**
 * Named amounts of a look. Strength is continuous; these only mark the
 * detents (and their labels) on the Strength row.
 */
export const LOOK_INTENSITY_PRESETS = {
  light: 0.4,
  standard: 0.7,
  strong: 1,
} as const

/** Where a fresh look starts, and what a Strength reset returns to. */
export const DEFAULT_LOOK_INTENSITY = LOOK_INTENSITY_PRESETS.standard

export function buildLUTContractSelectionState(
  lut: LoadedLUT,
): LUTContractSelectionState {
  const resolution = lut.profileResolution
  if (resolution.kind === 'confirmed') {
    return {
      status: 'confirmed',
      fingerprint: lut.fingerprint,
      profileId: describeContractInput(resolution.contract).id,
      confidence: resolution.confidence,
    }
  }
  if (resolution.kind === 'recommended') {
    return {
      status: 'recommended',
      fingerprint: lut.fingerprint,
      title: lut.title,
      sourceName: lut.sourceName,
      recommendations: resolution.recommendations,
    }
  }
  if (resolution.kind === 'unsupported-output') {
    return {
      status: 'unsupported-output',
      fingerprint: lut.fingerprint,
      title: lut.title,
      sourceName: lut.sourceName,
      recommendations: resolution.recommendations,
    }
  }
  return {
    status: 'unknown',
    fingerprint: lut.fingerprint,
    title: lut.title,
    sourceName: lut.sourceName,
  }
}

export function toCustomStyle(
  lut: LoadedLUT,
  options: { sha256?: string } = {},
) {
  return {
    name: lut.title || 'Custom LUT',
    currentIntensity: DEFAULT_LOOK_INTENSITY,
    defaultIntensity: DEFAULT_LOOK_INTENSITY,
    lutAsset: {
      format: 'cube' as const,
      dimension: lut.size as 17 | 33 | 65,
      title: lut.title,
      profileResolution: lut.profileResolution,
      lookResult: lut.lookResult,
      fingerprint: lut.fingerprint,
      sha256: options.sha256 ?? lut.sha256,
      sourceName: lut.sourceName,
    },
  }
}
