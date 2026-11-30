import type { ColorGamutId } from './constants'
import type { TransferFunctionId } from './log-encoding'

// Array indices are the dng_rgb_table primaries and gamma wire codes
// (DNG SDK 1.7.1, dng_big_table.h). dng_rgb_to_rgb_table_data uses P3 D65.
export const ADOBE_RGB_TABLE_PRIMARIES = [
  { id: 'srgb', gamut: 'srgb-rec709' },
  { id: 'adobe-rgb', gamut: 'adobe-rgb' },
  { id: 'prophoto', gamut: 'prophoto-rgb' },
  { id: 'p3', gamut: 'display-p3' },
  { id: 'rec2020', gamut: 'rec2020' },
] as const satisfies readonly { id: string; gamut: ColorGamutId }[]

export const ADOBE_RGB_TABLE_GAMMAS = [
  { id: 'linear', transfer: 'linear' },
  { id: 'srgb', transfer: 'srgb' },
  { id: 'gamma18', transfer: 'gamma18' },
  { id: 'gamma22', transfer: 'gamma22' },
  { id: 'rec2020-sdk', transfer: 'rec2020' },
] as const satisfies readonly { id: string; transfer: TransferFunctionId }[]

export interface AdobeRgbTableSpace {
  readonly primaries: (typeof ADOBE_RGB_TABLE_PRIMARIES)[number]['id']
  readonly gamma: (typeof ADOBE_RGB_TABLE_GAMMAS)[number]['id']
}

export function adobeRgbTableSignal({ primaries, gamma }: AdobeRgbTableSpace) {
  return {
    gamut: ADOBE_RGB_TABLE_PRIMARIES.find((entry) => entry.id === primaries)!
      .gamut,
    transfer: ADOBE_RGB_TABLE_GAMMAS.find((entry) => entry.id === gamma)!
      .transfer,
  }
}

/** The SDK identifiers, when an RGBTable can represent both signal fields. */
export function adobeRgbTableSpace(signal: {
  gamut: ColorGamutId
  transfer: TransferFunctionId
}): AdobeRgbTableSpace | undefined {
  const primaries = ADOBE_RGB_TABLE_PRIMARIES.find(
    (entry) => entry.gamut === signal.gamut,
  )
  const gamma = ADOBE_RGB_TABLE_GAMMAS.find(
    (entry) => entry.transfer === signal.transfer,
  )
  return primaries && gamma
    ? { primaries: primaries.id, gamma: gamma.id }
    : undefined
}
