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
// A color read through OKLCH comes back within single precision; a channel
// this close to the gamut's edge is on it.
const GAMUT_EPSILON = 1e-5
const GAMUT_EDGES = [-GAMUT_EPSILON, 1 + GAMUT_EPSILON]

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

/**
 * Linear sRGB of an OKLCH color, in double precision: along a line of one
 * lightness and hue, each channel is then a cubic in chroma.
 */
function linearSrgbOf(l: number, c: number, h: number): readonly number[] {
  const prophoto = oklabToLinearProPhoto(
    oklchToOklab([l, c, h / 360], [0, 0, 0]),
    [0, 0, 0],
  )
  return matVec3(PROPHOTO_TO_SRGB, [prophoto[0], prophoto[1], prophoto[2]])
}

function inGamut(linear: readonly number[]): boolean {
  return linear.every((v) => v >= GAMUT_EDGES[0] && v <= GAMUT_EDGES[1])
}

/** Where `f`, of opposite signs at `lo` and `hi`, crosses zero between them. */
function crossing(f: (c: number) => number, lo: number, hi: number): number {
  const rising = f(lo) < 0
  for (let step = 0; step < 60; step++) {
    const mid = (lo + hi) / 2
    if (f(mid) < 0 === rising) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * The real roots of a t² + b t + c, computed without cancellation; neither
 * is finite when a and b are both zero.
 */
function quadraticRoots(a: number, b: number, c: number): number[] {
  const discriminant = b * b - 4 * a * c
  if (discriminant < 0) return []
  const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant)) / 2
  return [q / a, c / q]
}

/**
 * The largest chroma, up to the one asked, that sRGB holds at this
 * lightness and hue. The colors it holds along the line need not start at
 * gray in one run (near a primary they leave and come back at its corner),
 * so the line is cut where any channel crosses an edge of the gamut: each
 * channel is a cubic, so between its turning points it crosses each edge
 * once at most, and sRGB holds each piece whole or not at all.
 */
function largestChroma(l: number, asked: number, h: number): number {
  const at = (c: number) => linearSrgbOf(l, c, h)
  if (inGamut(at(asked))) return asked
  // Each channel's cubic in t = c / asked, through t = 0, 1/3, 2/3 and 1,
  // turns where its derivative, 3 cubic t² + 2 square t + linear, is zero.
  const samples = [0, 1, 2, 3].map((k) => at((asked * k) / 3))
  const runs = [0, asked]
  for (let channel = 0; channel < 3; channel++) {
    const [y0, y1, y2, y3] = samples.map((sample) => sample[channel])
    const cubic = 4.5 * (y3 - 3 * y2 + 3 * y1 - y0)
    const square = 4.5 * (y2 - 2 * y1 + y0) - cubic
    const linear = 3 * (y1 - y0) - square / 3 - cubic / 9
    const roots = quadraticRoots(3 * cubic, 2 * square, linear)
    for (const t of roots) if (t > 0 && t < 1) runs.push(t * asked)
  }
  runs.sort((a, b) => a - b)
  const cuts = [...runs]
  for (let index = 1; index < runs.length; index++) {
    const [lo, hi] = [runs[index - 1], runs[index]]
    const [low, high] = [at(lo), at(hi)]
    for (let channel = 0; channel < 3; channel++)
      for (const edge of GAMUT_EDGES)
        if ((low[channel] - edge) * (high[channel] - edge) < 0)
          cuts.push(crossing((c) => at(c)[channel] - edge, lo, hi))
  }
  cuts.sort((a, b) => a - b)
  for (let index = cuts.length - 1; index > 0; index--) {
    const [below, top] = [cuts[index - 1], cuts[index]]
    if (top > below && inGamut(at((below + top) / 2))) return top
  }
  return 0
}

/**
 * The encoded display-sRGB color of an OKLCH color. One outside sRGB keeps
 * its lightness and hue and takes the largest chroma, up to the one asked,
 * that sRGB holds there.
 */
export function oklchToDisplaySrgb(color: Oklch): [number, number, number] {
  const l = Math.min(1, Math.max(0, color.l))
  const c = largestChroma(l, Math.max(0, color.c), color.h)
  const linear = linearSrgbOf(l, c, color.h)
  const encode = (v: number) => srgbEncode(Math.min(1, Math.max(0, v)))
  return [encode(linear[0]), encode(linear[1]), encode(linear[2])]
}
