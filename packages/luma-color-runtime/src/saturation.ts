import { linearProPhotoToOklab, oklabToLinearProPhoto } from './oklab'

export interface LumaColorSaturationParams {
  readonly userSaturation: number
  readonly userVibrance: number
}

export const USER_SATURATION_MIN = -100
export const USER_SATURATION_MAX = 100
export const USER_VIBRANCE_MIN = -100
export const USER_VIBRANCE_MAX = 100

export const USER_SATURATION_MAX_FACTOR = 1.0
export const USER_VIBRANCE_MAX_FACTOR = 0.5
export const VIBRANCE_CHROMA_REF = 0.25
export const SKIN_HUE_CENTER_DEG = 50
export const SKIN_HUE_SIGMA_DEG = 20
export const SKIN_PROTECT_STRENGTH = 0.5

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function finiteOrDefault(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function normalizeSaturationParams(
  input?: Partial<LumaColorSaturationParams> | null,
): LumaColorSaturationParams {
  return {
    userSaturation: clamp(
      finiteOrDefault(input?.userSaturation, 0),
      USER_SATURATION_MIN,
      USER_SATURATION_MAX,
    ),
    userVibrance: clamp(
      finiteOrDefault(input?.userVibrance, 0),
      USER_VIBRANCE_MIN,
      USER_VIBRANCE_MAX,
    ),
  }
}

const RAD_TO_DEG = 180 / Math.PI

const oklabScratch = new Float32Array(3)
const rgbScratch = new Float32Array(3)

/**
 * Applies user saturation and vibrance in place to the first `length` values
 * of interleaved linear ProPhoto RGB, one pixel at a time through OKLab.
 */
export function applyUserSaturationRow(
  scratch: Float32Array,
  length: number,
  saturation: number,
  vibrance: number,
): void {
  if (saturation === 0 && vibrance === 0) return

  const satFactor = Math.min(
    2,
    Math.max(0, 1 + (saturation / 100) * USER_SATURATION_MAX_FACTOR),
  )
  const vibranceAmount = (vibrance / 100) * USER_VIBRANCE_MAX_FACTOR

  for (let offset = 0; offset < length; offset += 3) {
    rgbScratch[0] = scratch[offset]
    rgbScratch[1] = scratch[offset + 1]
    rgbScratch[2] = scratch[offset + 2]

    linearProPhotoToOklab(rgbScratch, oklabScratch)
    const L = oklabScratch[0]
    const a = oklabScratch[1]
    const b = oklabScratch[2]

    // Without vibrance the factor is exactly 1: the weights below are finite
    // unless a or b is not a number, and then every output channel is NaN
    // either way.
    let vibFactor = 1
    if (vibrance !== 0) {
      const C = Math.sqrt(a * a + b * b)
      const gC =
        vibrance >= 0
          ? Math.min(
              1,
              Math.max(0, (VIBRANCE_CHROMA_REF - C) / VIBRANCE_CHROMA_REF),
            )
          : Math.min(1, Math.max(0, C / VIBRANCE_CHROMA_REF))

      // atan2 is within ±180°, so the difference from the skin hue stays
      // inside ±360°, where `% 360` is the identity: one conditional
      // subtraction wraps it to [-180°, 180°) exactly as the remainder does.
      const shifted = Math.atan2(b, a) * RAD_TO_DEG - SKIN_HUE_CENTER_DEG + 540
      const deltaHue = (shifted >= 360 ? shifted - 360 : shifted) - 180
      const t = deltaHue / SKIN_HUE_SIGMA_DEG
      const gSkin = 1 - SKIN_PROTECT_STRENGTH * Math.exp(-t * t)
      vibFactor = 1 + vibranceAmount * gC * gSkin
    }
    const chromaFactor = Math.max(0, satFactor * vibFactor)

    oklabScratch[0] = L
    oklabScratch[1] = a * chromaFactor
    oklabScratch[2] = b * chromaFactor

    oklabToLinearProPhoto(oklabScratch, rgbScratch)
    scratch[offset] = rgbScratch[0]
    scratch[offset + 1] = rgbScratch[1]
    scratch[offset + 2] = rgbScratch[2]
  }
}
