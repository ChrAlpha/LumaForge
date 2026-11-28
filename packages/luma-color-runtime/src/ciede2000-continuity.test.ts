import { expect, it } from 'vitest'

import { ciede2000, CIEDE2000_ANTIPODE_BLEND_DEG } from './color-difference'
import type { ColorTriplet } from './matrix'

const rad = Math.PI / 180
const eps = 0.0001
const steps = 1024

// Rotate about h' = 270° opposite a fixed h' = 90°. The inverse a-scale
// produces equal corrected chromas. Over this short arc even its variation
// enters a' only at third order in the offset.
function rotatingColor(chroma: number, offset: number): ColorTriplet {
  const power = chroma ** 7
  const scale = 1.5 - 0.5 * Math.sqrt(power / (power + 25 ** 7))
  const angle = offset * rad
  return [50, (chroma * Math.sin(angle)) / scale, -chroma * Math.cos(angle)]
}

// For equal lightness and corrected chroma the standard formula reduces
// independently to |ΔH'| / SH. Both branches have the same chord length.
function branchDistance(
  chroma: number,
  offset: number,
  meanHue: number,
): number {
  const t =
    1 -
    0.17 * Math.cos((meanHue - 30) * rad) +
    0.24 * Math.cos(2 * meanHue * rad) +
    0.32 * Math.cos((3 * meanHue + 6) * rad) -
    0.2 * Math.cos((4 * meanHue - 63) * rad)
  return (2 * chroma * Math.cos((offset * rad) / 2)) / (1 + 0.015 * chroma * t)
}

it.each([1, 3, 60])(
  'meets both standard branches continuously across the antipode at chroma %i',
  (chroma) => {
    expect(CIEDE2000_ANTIPODE_BLEND_DEG).toBe(eps)
    const fixed: ColorTriplet = [50, 0, chroma]
    let previous:
      { value: number; unwrapped: number; wrapped: number } | undefined
    for (let i = -2 * steps; i <= 2 * steps; i++) {
      const offset = i * (eps / steps)
      const moving = rotatingColor(chroma, offset)
      const value = ciede2000(fixed, moving)
      const unwrapped = branchDistance(chroma, offset, 180 + offset / 2)
      const wrapped = branchDistance(chroma, offset, offset / 2)
      const weight = Math.max(0, Math.min(1, i / steps))
      const expected = (1 - weight) * unwrapped + weight * wrapped
      expect(Math.abs(value - expected), String(offset)).toBeLessThanOrEqual(
        1e-12,
      )
      expect(ciede2000(moving, fixed)).toBe(value)
      if (previous) {
        const drift = Math.max(
          Math.abs(unwrapped - previous.unwrapped),
          Math.abs(wrapped - previous.wrapped),
        )
        const bound = Math.abs(wrapped - unwrapped) / steps + drift + 1e-12
        expect(
          Math.abs(value - previous.value),
          String(offset),
        ).toBeLessThanOrEqual(bound)
      }
      previous = { value, unwrapped, wrapped }
    }
  },
)
