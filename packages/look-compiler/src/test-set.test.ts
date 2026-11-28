import {
  createD65RgbTransform,
  D65_WHITE_XYZ,
} from '@lumaforge/luma-color-runtime'
import { canonicalizeJson } from '@lumaforge/render-engine/manifest'
import { expect, it, vi } from 'vitest'

import { generateLookTestSet, TEST_SET_CLASSES } from './test-set'
import { TEST_SET_DEFINITION } from './test-set-definition'

const set = generateLookTestSet()

function xyz(index: number) {
  const start = index * 3
  return [
    set.xyzD65[start],
    set.xyzD65[start + 1],
    set.xyzD65[start + 2],
  ] as const
}

it('pins the declaration digest and counts the union of the seven classes once', async () => {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalizeJson(TEST_SET_DEFINITION)),
  )
  const digest = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  expect(digest).toBe(
    'c5dd70715cd9a624c2d370313ef454f746845f7aca89d813765e6dba2f45f882',
  )
  expect(set.identity).toEqual({
    id: 'lumaforge-look-testset',
    version: 1,
    definition_sha256: digest,
    sample_count: 847,
  })
  expect(
    Object.fromEntries(
      TEST_SET_CLASSES.map((group) => [group, set.classes[group].length]),
    ),
  ).toEqual({
    gray: 43,
    lattice: 703,
    colorchecker: 72,
    skin: 26,
    sky: 25,
    foliage: 44,
    highlights: 35,
  })
  expect(new Set(Object.values(set.classes).flat()).size).toBe(847)
  const primaryIndices = [
    ...set.classes.gray.slice(0, 37),
    ...set.classes.lattice,
    ...set.classes.colorchecker,
    ...set.classes.highlights,
  ]
  expect(primaryIndices).toEqual(Array.from({ length: 847 }, (_, i) => i))
  expect(set.prophotoLinear).toHaveLength(3 * 847)
  expect(set.xyzD65).toHaveLength(3 * 847)
})

it('places all third stops on the D65 neutral axis and all highlights at their declared luminance', () => {
  for (let k = -24; k <= 12; k++) {
    const y = 0.18 * 2 ** (k / 3)
    xyz(set.classes.gray[k + 24]).forEach((channel, i) =>
      expect(channel).toBeCloseTo(D65_WHITE_XYZ[i] * y, 13),
    )
  }
  const rec2020 = createD65RgbTransform('rec2020')
  const hues = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, 1, 1],
    [1, 0, 1],
    [1, 1, 0],
  ] as const
  for (const [i, index] of set.classes.highlights.entries()) {
    const point = xyz(index)
    const y = 2 ** Math.floor(i / 7)
    expect(point[1]).toBe(y)
    const hueIndex = (i % 7) - 1
    if (hueIndex === -1) expect(point).toEqual(D65_WHITE_XYZ.map((c) => c * y))
    else {
      const hue = hues[hueIndex]
      const hueY = rec2020.toXyz(hue)[1]
      rec2020
        .fromXyz(point)
        .forEach((channel, j) =>
          expect(channel / y).toBeCloseTo(0.5 + (0.5 * hue[j]) / hueY, 5),
        )
    }
  }
})

it('keeps the BT.2020 lattice and tags its inclusive CIELAB boxes', () => {
  const rec2020 = createD65RgbTransform('rec2020')
  const subjectBoxes = [
    ['skin', [35, 85, 5, 30, 5, 35]],
    ['sky', [45, 85, -15, 5, -45, -15]],
    ['foliage', [25, 65, -45, -10, 15, 55]],
  ] as const
  for (const index of set.classes.lattice) {
    const point = xyz(index)
    expect(rec2020.fromXyz(point).every((c) => c >= 0 && c <= 1)).toBe(true)
    const [fx, fy, fz] = point.map((v, i) => {
      const t = v / D65_WHITE_XYZ[i]
      return t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29
    })
    const [l, a, b] = [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)].map(
      Math.round,
    )
    expect((l - 5) % 10).toBe(0)
    expect((a + 90) % 15).toBe(0)
    expect((b + 90) % 15).toBe(0)
    for (const [group, [l0, l1, a0, a1, b0, b1]] of subjectBoxes) {
      expect(set.classes[group].includes(index)).toBe(
        l >= l0 && l <= l1 && a >= a0 && a <= a1 && b >= b0 && b <= b1,
      )
    }
  }
})

it('uses the adapted zero-EV patch indices for overlapping classes', () => {
  const patches = set.classes.colorchecker
  // First X-Rite patch independently adapted from ICC D50 to D65.
  const first = xyz(patches[1])
  ;[0.10934149, 0.09708944, 0.06298179].forEach((value, i) =>
    expect(first[i]).toBeCloseTo(value, 8),
  )
  for (let i = 0; i < patches.length; i += 3) {
    const nominal = xyz(patches[i + 1])
    expect(xyz(patches[i])).toEqual(nominal.map((c) => c / 2))
    expect(xyz(patches[i + 2])).toEqual(nominal.map((c) => c * 2))
  }
  for (const [group, members] of [
    ['gray', [19, 20, 21, 22, 23, 24]],
    ['skin', [1, 2]],
    ['sky', [3]],
    ['foliage', [4, 11]],
  ] as const) {
    expect(set.classes[group].filter((i) => patches.includes(i))).toEqual(
      members.map((patch) => patches[3 * (patch - 1) + 1]),
    )
  }
})

const approximatedMath = [
  'acos',
  'acosh',
  'asin',
  'asinh',
  'atan',
  'atanh',
  'atan2',
  'cbrt',
  'cos',
  'cosh',
  'exp',
  'expm1',
  'hypot',
  'log',
  'log1p',
  'log2',
  'log10',
  'pow',
  'sin',
  'sinh',
  'sqrt',
  'tan',
  'tanh',
] as const

function adjacent(value: number, direction: number): number {
  if (!Number.isFinite(value)) return value
  if (value === 0) return direction * Number.MIN_VALUE
  const bits = new DataView(new ArrayBuffer(8))
  bits.setFloat64(0, value)
  bits.setBigUint64(
    0,
    bits.getBigUint64(0) + BigInt(value > 0 ? direction : -direction),
  )
  return bits.getFloat64(0)
}

it.each([-1, 1])(
  'keeps every test-set bit across JS engine Math rounding (%i ULP)',
  async (direction) => {
    vi.resetModules()
    let regenerated
    try {
      for (const name of approximatedMath) {
        const original: (...args: number[]) => number = Math[name]
        vi.spyOn(Math, name).mockImplementation((...args: number[]) =>
          adjacent(original(...args), direction),
        )
      }
      const { generateLookTestSet: generate } = await import('./test-set')
      regenerated = generate()
    } finally {
      vi.restoreAllMocks()
    }
    expect(new Uint8Array(regenerated.xyzD65.buffer)).toEqual(
      new Uint8Array(set.xyzD65.buffer),
    )
    expect(new Uint8Array(regenerated.prophotoLinear.buffer)).toEqual(
      new Uint8Array(set.prophotoLinear.buffer),
    )
    expect(regenerated.classes).toEqual(set.classes)
    expect(regenerated.identity).toEqual(set.identity)
  },
)
