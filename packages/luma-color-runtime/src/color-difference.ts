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

export const CIEDE2000_ANTIPODE_BLEND_DEG = 0.0001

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
 * CIEDE2000 with unit weights and angles in degrees. On the wrapped side
 * within 0.0001 degrees of opposite hues, interpolate the two complete
 * distances linearly from the unwrapped tie to the standard wrapped result.
 * All other pairs use the standard formula. Near the antipode, a hue within
 * engine rounding noise of 0 degrees can still change the tie convention.
 * Sharma, Wu & Dalal (2005), equations 2–22:
 * https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/ciede2000noteCRNA.pdf
 */
export function ciede2000(
  [l1, a1, b1]: ColorTriplet,
  [l2, a2, b2]: ColorTriplet,
): number {
  const meanChroma = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const aScale = 1 + (1 - chromaRatio(meanChroma)) / 2
  const a1Prime = aScale * a1
  const a2Prime = aScale * a2
  const c1 = Math.hypot(a1Prime, b1)
  const c2 = Math.hypot(a2Prime, b2)
  const h1 = hueDegrees(a1Prime, b1)
  const h2 = hueDegrees(a2Prime, b2)

  const l = (l1 + l2) / 2
  const c = (c1 + c2) / 2
  const lightnessOffset = (l - 50) ** 2
  const sl = 1 + (0.015 * lightnessOffset) / Math.sqrt(20 + lightnessOffset)
  const dl = (l2 - l1) / sl
  const dc = (c2 - c1) / (1 + 0.045 * c)
  const hueScale = 2 * Math.sqrt(c1 * c2)
  const rotationScale = -2 * chromaRatio(c)

  function distance(hueDifference: number, meanHue: number): number {
    const t =
      1 -
      0.17 * Math.cos((meanHue - 30) * radians) +
      0.24 * Math.cos(2 * meanHue * radians) +
      0.32 * Math.cos((3 * meanHue + 6) * radians) -
      0.2 * Math.cos((4 * meanHue - 63) * radians)
    const rotation = 30 * Math.exp(-(((meanHue - 275) / 25) ** 2))
    const rt = rotationScale * Math.sin(2 * rotation * radians)
    const sh = 1 + 0.015 * c * t
    const dh = (hueScale * Math.sin((hueDifference / 2) * radians)) / sh
    return Math.sqrt(dl * dl + dc * dc + dh * dh + rt * dc * dh)
  }

  if (c1 === 0 || c2 === 0) return distance(0, h1 + h2)
  const hueDifference = h2 - h1
  const meanHue = (h1 + h2) / 2
  // The determinant of (a1', b1), (a2', b2). Factoring out their common
  // a-scale preserves the zero of an exactly antiparallel pair.
  const cross = aScale * (a1 * b2 - a2 * b1)
  if (hueDifference * cross >= 0) return distance(hueDifference, meanHue)

  const wrapped = distance(
    hueDifference + (hueDifference > 0 ? -360 : 360),
    meanHue + (meanHue < 180 ? 180 : -180),
  )
  const dot = a1Prime * a2Prime + b1 * b2
  const phi = Math.atan2(Math.abs(cross), -dot) / radians
  if (phi >= CIEDE2000_ANTIPODE_BLEND_DEG) return wrapped
  const weight = phi / CIEDE2000_ANTIPODE_BLEND_DEG
  return (1 - weight) * distance(hueDifference, meanHue) + weight * wrapped
}
