import type { ColorTriplet } from '@lumaforge/luma-color-runtime'
import {
  cielabToXyz,
  createD65RgbTransform,
  D65_WHITE_XYZ,
} from '@lumaforge/luma-color-runtime'

import { canonicalDigest } from './canonical-digest'
import { TEST_SET_DEFINITION as definition } from './test-set-definition'

const subjectClasses = ['skin', 'sky', 'foliage'] as const
export const TEST_SET_CLASSES = Object.freeze([
  'gray',
  'lattice',
  'colorchecker',
  ...subjectClasses,
  'highlights',
] as const)
export type TestSetClass = (typeof TEST_SET_CLASSES)[number]

export interface LookTestSet {
  readonly identity: {
    readonly id: typeof definition.id
    readonly version: typeof definition.version
    readonly definition_sha256: string
    readonly sample_count: number
  }
  /** Both arrays use the same sample indices as classes, with three channels per sample. */
  readonly xyzD65: Float64Array
  readonly prophotoLinear: Float64Array
  readonly classes: Readonly<Record<TestSetClass, number[]>>
}

const definitionHash = canonicalDigest(definition)

function scaled([x, y, z]: ColorTriplet, factor: number): ColorTriplet {
  return [x * factor, y * factor, z * factor]
}

function within(value: number, [min, max]: readonly [number, number]): boolean {
  return value >= min && value <= max
}

function adaptChartPatch(lab: ColorTriplet): ColorTriplet {
  const { white_xyz, bradford_to_d65 } = definition.colorchecker
  const [x, y, z] = cielabToXyz(lab, white_xyz)
  const apply = (row: ColorTriplet) => row[0] * x + row[1] * y + row[2] * z
  return [
    apply(bradford_to_d65[0]),
    apply(bradford_to_d65[1]),
    apply(bradford_to_d65[2]),
  ]
}

function generateLookTestSet(): LookTestSet {
  const { gray, lattice, colorchecker, highlights } = definition
  const rec2020 = createD65RgbTransform(definition.linear_gamut)
  const prophoto = createD65RgbTransform('prophoto-rgb')
  const classes: Record<TestSetClass, number[]> = {
    gray: [],
    lattice: [],
    colorchecker: [],
    skin: [],
    sky: [],
    foliage: [],
    highlights: [],
  }
  const xyzD65: number[] = []
  const prophotoLinear: number[] = []
  function append(xyz: ColorTriplet, group: TestSetClass): number {
    const index = xyzD65.length / 3
    xyzD65.push(...xyz)
    prophotoLinear.push(...prophoto.fromXyz(xyz))
    classes[group].push(index)
    return index
  }

  for (let k = gray.third_stops[0]; k <= gray.third_stops[1]; k++) {
    const octave = Math.floor(k / 3)
    const wholeStops = octave < 0 ? 1 / (1 << -octave) : 1 << octave
    const y =
      gray.middle_gray * wholeStops * gray.octave_factors[k - 3 * octave]
    append(scaled(D65_WHITE_XYZ, y), 'gray')
  }

  const { lightness, opponent } = lattice
  for (let l = lightness.min; l <= lightness.max; l += lightness.step) {
    for (let a = opponent.min; a <= opponent.max; a += opponent.step) {
      for (let b = opponent.min; b <= opponent.max; b += opponent.step) {
        const xyz = cielabToXyz([l, a, b], D65_WHITE_XYZ)
        if (
          !rec2020
            .fromXyz(xyz)
            .every((channel) => within(channel, lattice.channel_bounds))
        )
          continue
        const index = append(xyz, 'lattice')
        for (const group of subjectClasses) {
          const box = definition[group]
          if (within(l, box.l) && within(a, box.a) && within(b, box.b))
            classes[group].push(index)
        }
      }
    }
  }

  for (const [patch, lab] of colorchecker.lab_d50.entries()) {
    const xyz = adaptChartPatch(lab)
    for (const scale of colorchecker.exposure_multipliers) {
      const index = append(scaled(xyz, scale), 'colorchecker')
      if (scale === 1) {
        for (const group of ['gray', ...subjectClasses] as const) {
          const members: readonly number[] =
            definition[group].patches_at_zero_ev
          if (members.includes(patch + 1)) classes[group].push(index)
        }
      }
    }
  }

  for (const luminance of highlights.luminances) {
    append(scaled(D65_WHITE_XYZ, luminance), 'highlights')
    for (const hue of highlights.primaries_and_secondaries) {
      const [x, y, z] = rec2020.toXyz(hue)
      const neutral = 1 - highlights.chroma
      append(
        scaled(
          [
            neutral * D65_WHITE_XYZ[0] + (highlights.chroma * x) / y,
            1,
            neutral * D65_WHITE_XYZ[2] + (highlights.chroma * z) / y,
          ],
          luminance,
        ),
        'highlights',
      )
    }
  }

  return {
    identity: {
      id: definition.id,
      version: definition.version,
      definition_sha256: definitionHash,
      sample_count: xyzD65.length / 3,
    },
    xyzD65: new Float64Array(xyzD65),
    prophotoLinear: new Float64Array(prophotoLinear),
    classes,
  }
}

const samples = generateLookTestSet()
export const testSetIdentity = Object.freeze(samples.identity)

/** Disposable scene samples and class membership for a target model. */
export function copyLookTestSet(): LookTestSet {
  return structuredClone(samples)
}

export function referenceRows(): Float32Array {
  return new Float32Array(samples.prophotoLinear)
}

export function classSampleCount(group: TestSetClass): number {
  return samples.classes[group].length
}

export function classDifferences(
  group: TestSetClass,
  differences: readonly number[],
): number[] {
  return samples.classes[group].map((index) => differences[index])
}
