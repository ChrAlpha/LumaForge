import { srgbDecode, srgbEncode } from './log-encoding'
import { getGamutMatrix } from './matrix'
import { linearProPhotoToOklab, oklabToLinearProPhoto } from './oklab'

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

function apply(m: ArrayLike<number>, v: ArrayLike<number>): number[] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ]
}

/** An encoded display-sRGB color, each channel in [0, 1], as OKLCH. */
export function displaySrgbToOklch(rgb: ArrayLike<number>): Oklch {
  const linear = [srgbDecode(rgb[0]), srgbDecode(rgb[1]), srgbDecode(rgb[2])]
  const lab = linearProPhotoToOklab(apply(SRGB_TO_PROPHOTO, linear))
  const c = Math.hypot(lab[1], lab[2])
  const degrees = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI
  return { l: lab[0], c, h: degrees < 0 ? degrees + 360 : degrees }
}

function linearSrgbOf({ l, c, h }: Oklch): number[] {
  const radians = (h * Math.PI) / 180
  const prophoto = oklabToLinearProPhoto([
    l,
    c * Math.cos(radians),
    c * Math.sin(radians),
  ])
  return apply(PROPHOTO_TO_SRGB, prophoto)
}

function inGamut(linear: readonly number[]): boolean {
  return linear.every((v) => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON)
}

/**
 * The encoded display-sRGB color of an OKLCH color. One outside sRGB keeps
 * its lightness and hue and takes the largest chroma sRGB holds there.
 */
export function oklchToDisplaySrgb(color: Oklch): [number, number, number] {
  const l = Math.min(1, Math.max(0, color.l))
  let linear = linearSrgbOf({ ...color, l })
  if (!inGamut(linear)) {
    let inside = 0
    let outside = Math.max(0, color.c)
    for (let step = 0; step < 32; step++) {
      const c = (inside + outside) / 2
      if (inGamut(linearSrgbOf({ l, c, h: color.h }))) inside = c
      else outside = c
    }
    linear = linearSrgbOf({ l, c: inside, h: color.h })
  }
  const encode = (v: number) => srgbEncode(Math.min(1, Math.max(0, v)))
  return [encode(linear[0]), encode(linear[1]), encode(linear[2])]
}
