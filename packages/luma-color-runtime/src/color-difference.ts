import { srgbDecode } from './log-encoding'
import type { ColorTriplet } from './matrix'
import { createD65RgbTransform, D65_WHITE_XYZ } from './matrix'

const srgb = createD65RgbTransform('srgb-rec709')
const delta = 6 / 29
const linearSlope = 3 * delta * delta

function labF(t: number): number {
  return t > delta * delta * delta ? Math.cbrt(t) : t / linearSlope + 4 / 29
}

function inverseLabF(t: number): number {
  return t > delta ? t * t * t : linearSlope * (t - 4 / 29)
}

/** Relative XYZ for CIELAB measured under the supplied white (Yn = 1). */
export function cielabToXyz(
  [l, a, b]: ColorTriplet,
  white: ColorTriplet,
): ColorTriplet {
  const fy = (l + 16) / 116
  return [
    white[0] * inverseLabF(fy + a / 500),
    white[1] * inverseLabF(fy),
    white[2] * inverseLabF(fy - b / 200),
  ]
}

/** IEC 61966-2-1 encoded sRGB in [0, 1] to CIELAB relative to D65. A stored 8-bit code enters as k/255. */
export function srgbToCielab(encoded: ColorTriplet): ColorTriplet {
  if (!encoded.every((value) => value >= 0 && value <= 1))
    throw new RangeError('Encoded sRGB must be in [0, 1].')
  const [r, g, b] = encoded
  const [x, y, z] = srgb.toXyz([srgbDecode(r), srgbDecode(g), srgbDecode(b)])
  const fy = labF(y)
  return [
    116 * fy - 16,
    500 * (labF(x / D65_WHITE_XYZ[0]) - fy),
    200 * (fy - labF(z / D65_WHITE_XYZ[2])),
  ]
}

const radians = Math.PI / 180

function hueDegrees(a: number, b: number): number {
  const h = Math.atan2(b, a) / radians
  return h < 0 ? h + 360 : h
}

function chromaRatio(chroma: number): number {
  const power = chroma ** 7
  return Math.sqrt(power / (power + 25 ** 7))
}

/**
 * CIEDE2000, kL = kC = kH = 1. Angles in the formula are in degrees.
 * Sharma, Wu & Dalal (2005), equations 2–22:
 * https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/ciede2000noteCRNA.pdf
 */
export function ciede2000(
  [l1, a1, b1]: ColorTriplet,
  [l2, a2, b2]: ColorTriplet,
): number {
  const meanChroma = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const aScale = 1 + (1 - chromaRatio(meanChroma)) / 2
  const c1 = Math.hypot(aScale * a1, b1)
  const c2 = Math.hypot(aScale * a2, b2)
  const h1 = hueDegrees(aScale * a1, b1)
  const h2 = hueDegrees(aScale * a2, b2)

  // The cross product has the sign of sin(h2 - h1). Both a coordinates
  // share the same positive scale, which cancels from the sign test.
  const hueCross = a1 * b2 - a2 * b1
  let hueDifference = h2 - h1
  let meanHue = (h1 + h2) / 2
  if (c1 === 0 || c2 === 0) {
    hueDifference = 0
    meanHue = h1 + h2
  } else if (hueDifference * hueCross < 0) {
    // The shorter arc crosses 0 degrees. Exactly opposite hues keep the
    // arithmetic mean even if subtracting rounded angles exceeds 180.
    hueDifference += hueDifference > 0 ? -360 : 360
    meanHue += meanHue < 180 ? 180 : -180
  }

  const l = (l1 + l2) / 2
  const c = (c1 + c2) / 2
  const t =
    1 -
    0.17 * Math.cos((meanHue - 30) * radians) +
    0.24 * Math.cos(2 * meanHue * radians) +
    0.32 * Math.cos((3 * meanHue + 6) * radians) -
    0.2 * Math.cos((4 * meanHue - 63) * radians)
  const rotation = 30 * Math.exp(-(((meanHue - 275) / 25) ** 2))
  const rt = -2 * chromaRatio(c) * Math.sin(2 * rotation * radians)
  const lightnessOffset = (l - 50) ** 2
  const sl = 1 + (0.015 * lightnessOffset) / Math.sqrt(20 + lightnessOffset)
  const sc = 1 + 0.045 * c
  const sh = 1 + 0.015 * c * t

  const dl = (l2 - l1) / sl
  const dc = (c2 - c1) / sc
  const dh =
    (2 * Math.sqrt(c1 * c2) * Math.sin((hueDifference / 2) * radians)) / sh
  return Math.sqrt(dl * dl + dc * dc + dh * dh + rt * dc * dh)
}
