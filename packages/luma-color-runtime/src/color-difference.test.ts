import { describe, expect, it } from 'vitest'

import { ciede2000, cielabToXyz, srgbToCielab } from './color-difference'
import type { ColorTriplet } from './matrix'
import { D65_WHITE_XYZ } from './matrix'

// G. Sharma, W. Wu & E. N. Dalal (2005), Table 1, in the authors' order.
// https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt
const sharma: readonly [ColorTriplet, ColorTriplet, number][] = [
  [[50.0, 2.6772, -79.7751], [50.0, 0.0, -82.7485], 2.0425],
  [[50.0, 3.1571, -77.2803], [50.0, 0.0, -82.7485], 2.8615],
  [[50.0, 2.8361, -74.02], [50.0, 0.0, -82.7485], 3.4412],
  [[50.0, -1.3802, -84.2814], [50.0, 0.0, -82.7485], 1.0],
  [[50.0, -1.1848, -84.8006], [50.0, 0.0, -82.7485], 1.0],
  [[50.0, -0.9009, -85.5211], [50.0, 0.0, -82.7485], 1.0],
  [[50.0, 0.0, 0.0], [50.0, -1.0, 2.0], 2.3669],
  [[50.0, -1.0, 2.0], [50.0, 0.0, 0.0], 2.3669],
  [[50.0, 2.49, -0.001], [50.0, -2.49, 0.0009], 7.1792],
  [[50.0, 2.49, -0.001], [50.0, -2.49, 0.001], 7.1792],
  [[50.0, 2.49, -0.001], [50.0, -2.49, 0.0011], 7.2195],
  [[50.0, 2.49, -0.001], [50.0, -2.49, 0.0012], 7.2195],
  [[50.0, -0.001, 2.49], [50.0, 0.0009, -2.49], 4.8045],
  [[50.0, -0.001, 2.49], [50.0, 0.001, -2.49], 4.8045],
  [[50.0, -0.001, 2.49], [50.0, 0.0011, -2.49], 4.7461],
  [[50.0, 2.5, 0.0], [50.0, 0.0, -2.5], 4.3065],
  [[50.0, 2.5, 0.0], [73.0, 25.0, -18.0], 27.1492],
  [[50.0, 2.5, 0.0], [61.0, -5.0, 29.0], 22.8977],
  [[50.0, 2.5, 0.0], [56.0, -27.0, -3.0], 31.903],
  [[50.0, 2.5, 0.0], [58.0, 24.0, 15.0], 19.4535],
  [[50.0, 2.5, 0.0], [50.0, 3.1736, 0.5854], 1.0],
  [[50.0, 2.5, 0.0], [50.0, 3.2972, 0.0], 1.0],
  [[50.0, 2.5, 0.0], [50.0, 1.8634, 0.5757], 1.0],
  [[50.0, 2.5, 0.0], [50.0, 3.2592, 0.335], 1.0],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[63.0109, -31.0961, -5.8663], [62.8187, -29.7946, -4.0864], 1.263],
  [[61.2901, 3.7196, -5.3901], [61.4292, 2.248, -4.962], 1.8731],
  [[35.0831, -44.1164, 3.7933], [35.0232, -40.0716, 1.5901], 1.8645],
  [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
  [[36.4612, 47.858, 18.3852], [36.2715, 50.5065, 21.2231], 1.4146],
  [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441],
  [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381],
  [[6.7747, -0.2908, -2.4247], [5.8714, -0.0985, -2.2286], 0.6377],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
]

describe('reproduces Sharma, Wu and Dalal CIEDE2000 Table 1', () => {
  it.each(sharma)('%j and %j give %d within 1e-4', (left, right, expected) => {
    expect(Math.abs(ciede2000(left, right) - expected)).toBeLessThanOrEqual(
      1e-4,
    )
    expect(Math.abs(ciede2000(right, left) - expected)).toBeLessThanOrEqual(
      1e-4,
    )
  })
})

it('takes the 180-degree branch for opposite hues with unequal chroma', () => {
  const left: ColorTriplet = [50, 1, -27]
  const right: ColorTriplet = [50, -2, 54]
  const at = ciede2000(left, right)
  // Approaching the discontinuity from below 180 degrees gives its value
  // at the tie. The other side uses the opposite mean hue.
  expect(at).toBeCloseTo(ciede2000(left, [50, -2.00000001, 54]), 7)
  expect(Math.abs(at - ciede2000(left, [50, -1.99999999, 54]))).toBeGreaterThan(
    1,
  )
  expect(ciede2000(right, left)).toBeCloseTo(at, 12)
})

it('converts continuous sRGB and stored codes through their EOTF to D65 CIELAB', () => {
  expect(srgbToCielab([0, 0, 0])).toEqual([0, 0, 0])
  for (const [code, lightness] of [
    [10, 2.74175],
    [11, 3.02291],
    [128, 53.58501],
    [255, 100],
  ]) {
    const [l, a, b] = srgbToCielab([code / 255, code / 255, code / 255])
    expect(l).toBeCloseTo(lightness, 4)
    expect(a).toBeCloseTo(0, 4)
    expect(b).toBeCloseTo(0, 4)
  }
  const [l, a, b] = srgbToCielab([1, 0, 0])
  expect(l).toBeCloseTo(53.237, 2)
  expect(a).toBeCloseTo(80.09, 2)
  expect(b).toBeCloseTo(67.203, 2)
})

it('inverts both CIELAB segments with the named reference white', () => {
  expect(cielabToXyz([100, 0, 0], D65_WHITE_XYZ)).toEqual(D65_WHITE_XYZ)
  const white = [0.9642, 1, 0.8249] as const
  expect(cielabToXyz([100, 0, 0], white)).toEqual(white)
  expect(cielabToXyz([0, 0, 0], white)).toEqual([0, 0, 0])
  expect(cielabToXyz([8, 0, 0], white)[1]).toBeCloseTo((6 / 29) ** 3, 15)
})
