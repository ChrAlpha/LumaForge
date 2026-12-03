import { srgbDecode, srgbEncode } from './log-encoding'
import { getGamutMatrix, matVec3 } from './matrix'
import {
  linearProPhotoToOklab,
  oklabToLinearProPhoto,
  oklabToOklch,
  oklchToOklab,
} from './oklab'

/** A color as OKLCH: lightness and chroma, and hue in degrees from 0 below 360. */
export interface Oklch {
  readonly l: number
  readonly c: number
  readonly h: number
}

const SRGB_TO_PROPHOTO = getGamutMatrix('srgb-rec709', 'prophoto-rgb')
const PROPHOTO_TO_SRGB = getGamutMatrix('prophoto-rgb', 'srgb-rec709')
// The OKLab round trip runs in single precision; a channel this close to the
// gamut's edge is on it.
const GAMUT_EPSILON = 1e-5
// Steps from the asked chroma down to zero that find where sRGB first holds
// the color, before bisection refines it.
const CHROMA_SCAN_STEPS = 256

/** An encoded display-sRGB color, each channel in [0, 1], as OKLCH. */
export function displaySrgbToOklch(rgb: ArrayLike<number>): Oklch {
  const linear = matVec3(SRGB_TO_PROPHOTO, [
    srgbDecode(rgb[0]),
    srgbDecode(rgb[1]),
    srgbDecode(rgb[2]),
  ])
  const [l, c, h] = oklabToOklch(linearProPhotoToOklab(linear))
  return { l, c, h: h * 360 }
}

function linearSrgbOf(l: number, c: number, h: number): readonly number[] {
  const prophoto = oklabToLinearProPhoto(oklchToOklab([l, c, h / 360]))
  return matVec3(PROPHOTO_TO_SRGB, [prophoto[0], prophoto[1], prophoto[2]])
}

function inGamut(linear: readonly number[]): boolean {
  return linear.every((v) => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON)
}

/**
 * The encoded display-sRGB color of an OKLCH color. One outside sRGB keeps
 * its lightness and hue and takes the largest chroma, up to the one asked,
 * that sRGB holds there. Along a hue the colors sRGB holds need not start
 * at gray in one run: near a primary they leave and come back at its
 * corner, so the search walks down from the asked chroma, and `held`, a
 * chroma known to fit at this lightness and hue (the color being moved),
 * is never lost.
 */
export function oklchToDisplaySrgb(
  color: Oklch,
  held?: number,
): [number, number, number] {
  const l = Math.min(1, Math.max(0, color.l))
  const asked = Math.max(0, color.c)
  let linear = linearSrgbOf(l, asked, color.h)
  if (!inGamut(linear)) {
    let inside = 0
    let outside = asked
    for (let step = 1; step <= CHROMA_SCAN_STEPS; step++) {
      const c = asked * (1 - step / CHROMA_SCAN_STEPS)
      if (inGamut(linearSrgbOf(l, c, color.h))) {
        inside = c
        outside = asked * (1 - (step - 1) / CHROMA_SCAN_STEPS)
        break
      }
    }
    for (let step = 0; step < 32; step++) {
      const c = (inside + outside) / 2
      if (inGamut(linearSrgbOf(l, c, color.h))) inside = c
      else outside = c
    }
    if (
      held !== undefined &&
      held > inside &&
      held <= asked &&
      inGamut(linearSrgbOf(l, held, color.h))
    )
      inside = held
    linear = linearSrgbOf(l, inside, color.h)
  }
  const encode = (v: number) => srgbEncode(Math.min(1, Math.max(0, v)))
  return [encode(linear[0]), encode(linear[1]), encode(linear[2])]
}
