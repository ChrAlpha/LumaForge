// @vitest-environment node
import type {
  ColorGraphIntentInput,
  ExportColorGraphStep,
  Look,
} from '@lumaforge/luma-color-runtime'
import {
  createRecipeLook,
  getLUTColorProfile,
  normalizeColorGraphIntent,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { expect, it } from 'vitest'

import { colorGraphIdentity } from './color-graph-descriptor'
import { tableLook } from './look.fixture'
import { fingerprintLook, lookIdentityFromDescriptor } from './look-identity'

// These paths name the numeric inputs that the descriptor records. Any
// other numeric value an executor carries must have no effect on identity.
// A parametric look's step records its operator and parameters instead of
// its table, so its declared numbers are listed per look below.
const triple = (key: string) => [0, 1, 2].map((i) => `${key}.${i}`)
const bands = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
]
const declaredNumbers: Record<ExportColorGraphStep['kind'], readonly string[]> =
  {
    'input-linear-prophoto': [],
    'raw-render-exposure': ['ev'],
    'user-color-balance': [
      'temperature',
      'tint',
      ...triple('luminanceCoefficients'),
    ],
    'user-exposure': ['ev'],
    'user-contrast': ['amount', 'pivot', ...triple('luminanceCoefficients')],
    'user-regional-tone': [
      'highlights',
      'shadows',
      'whites',
      'blacks',
      'pivot',
      ...triple('luminanceCoefficients'),
    ],
    'user-saturation': [
      'saturation',
      'vibrance',
      'satMaxFactor',
      'vibMaxFactor',
      'chromaRef',
      'skinHueCenterDeg',
      'skinHueSigmaDeg',
      'skinProtectStrength',
    ],
    'user-selective-color': [
      'chromaClampLow',
      'chromaClampHigh',
      'constantsVersion',
      ...bands.flatMap((band) =>
        ['hue', 'saturation', 'lightness'].map((axis) =>
          ['bands', band, axis].join('.'),
        ),
      ),
    ],
    'gamut-to-lut-input': [],
    'encode-lut-transfer': [],
    lut3d: ['size', ...triple('domainMin'), ...triple('domainMax')],
    'lut-output-to-srgb': ['intensity'],
    'lut-hdr-output-to-srgb': [
      'intensity',
      'referenceWhiteNits',
      'nominalPeakNits',
      'hlgSystemGamma',
    ],
    'output-srgb': [],
  }

function adjacentFloat(
  value: number,
  direction: 1 | -1,
  float32: boolean,
): number {
  if (value === 0) return direction * (float32 ? 2 ** -149 : Number.MIN_VALUE)
  const bits = new DataView(new ArrayBuffer(8))
  const delta = value > 0 ? direction : -direction
  if (float32) {
    bits.setFloat32(0, value)
    bits.setUint32(0, bits.getUint32(0) + delta)
    return bits.getFloat32(0)
  }
  bits.setFloat64(0, value)
  bits.setBigUint64(0, bits.getBigUint64(0) + BigInt(delta))
  return bits.getFloat64(0)
}

type NumericField = {
  path: string
  owner: Record<string, unknown>
  key: string
  value: number
  float32: boolean
}

function* numericFields(
  record: object,
  skipLutTable: boolean,
  prefix = '',
): Generator<NumericField> {
  const owner = record as Record<string, unknown>
  for (const [key, value] of Object.entries(owner)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (skipLutTable && path === 'data') continue
    if (typeof value === 'number') {
      yield { path, owner, key, value, float32: record instanceof Float32Array }
    } else if (value && typeof value === 'object') {
      yield* numericFields(value, skipLutTable, path)
    }
  }
}

const logLut = tableLook({
  ...getLUTColorProfile('panasonic-vgamut-vlog')!,
  role: 'technical-output',
  outputGamut: 'display-p3',
  outputTransfer: 'srgb',
  outputRange: 'full',
})

const recipe = createRecipeLook(
  {
    controlPoints: [
      { source: [0.8, 0.3, 0.2], target: [0.85, 0.35, 0.18] },
      { source: [0.2, 0.4, 0.7], target: [0.15, 0.42, 0.75] },
      { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.47] },
    ],
  },
  17,
)
if (!recipe.ok) throw new Error(recipe.issues[0].message)

/** A recipe step declares its size, its operator version and every control point coordinate. */
function recipeDeclaredNumbers(
  step: Extract<ExportColorGraphStep, { kind: 'lut3d' }>,
): readonly string[] {
  if (!step.parametric) return declaredNumbers.lut3d
  return [
    'size',
    'parametric.operatorVersion',
    ...Array.from(
      numericFields(step.parametric.params, false, 'parametric.params'),
      ({ path }) => path,
    ),
  ]
}

const cases: {
  name: string
  intent?: ColorGraphIntentInput
  lut?: Look
  rawEv?: number
}[] = [
  { name: 'neutral color' },
  {
    name: 'all user fields with partial HSL',
    intent: {
      userExposureEv: 0.5,
      userContrast: 12,
      userHighlights: -20,
      userShadows: 15,
      userWhites: -8,
      userBlacks: 6,
      userTemperature: 10,
      userTint: -4,
      userSaturation: 7,
      userVibrance: 18,
      selectiveColor: {
        red: { hue: 10 },
        blue: { saturation: -30, lightness: 5 },
      },
    },
  },
  { name: 'a log-input LUT', lut: logLut },
  {
    name: 'a fractional LUT output blend',
    lut: logLut,
    intent: { intensity: 0.37 },
  },
  {
    name: 'a scene-creative log LUT with an HDR rendition',
    lut: tableLook({
      ...getLUTColorProfile('sony-sgamut3cine-slog3')!,
      role: 'scene-creative',
      outputGamut: 's-gamut3-cine',
      outputTransfer: 's-log3',
      outputRange: 'full',
    }),
  },
  ...(['pq', 'hlg'] as const).map((transfer) => ({
    name: `a LUT with a ${transfer.toUpperCase()} output`,
    lut: tableLook({
      ...getLUTColorProfile('panasonic-vgamut-vlog')!,
      role: 'combined-look-output',
      outputGamut: 'rec2020',
      outputTransfer: transfer,
      outputRange: 'full',
    }),
    intent: { intensity: 0.37 },
  })),
  { name: 'a nonzero recorded RAW exposure', rawEv: -0.25 },
  { name: 'a parametric recipe look', lut: recipe.look },
]

it.each(cases)(
  'fingerprints exactly the declared numbers of $name across JS engine rounding differences',
  ({ intent, lut = null, rawEv = 0 }) => {
    const graph = resolveExportColorGraph({
      ...normalizeColorGraphIntent({ ...intent }, { defaultIntensity: 1 }),
      look: lut,
      rawRenderExposure: {
        ev: rawEv,
        multiplier: 2 ** rawEv,
        source: 'dng-baseline',
      },
    })
    if (!graph.supported) throw new Error(graph.message)
    // Executors share literal coefficient vectors across steps. Clone each
    // step separately so a mutation changes one numeric leaf at a time.
    const probe = {
      ...graph,
      steps: graph.steps.map((step) => structuredClone(step)),
    }
    const baseline = colorGraphIdentity(probe)
    const record = lookIdentityFromDescriptor(baseline.descriptor)
    const lookHash = record && fingerprintLook(record)
    for (const step of probe.steps) {
      const declared = new Set(
        step.kind === 'lut3d'
          ? recipeDeclaredNumbers(step)
          : declaredNumbers[step.kind],
      )
      const visited = new Set<string>()
      for (const field of numericFields(step, step.kind === 'lut3d')) {
        for (const direction of [-1, 1] as const) {
          const where = `${step.kind}.${field.path} (${direction} ULP)`
          const adjacent = adjacentFloat(field.value, direction, field.float32)
          field.owner[field.key] = adjacent
          expect(field.owner[field.key], where).not.toBe(field.value)
          const actual = colorGraphIdentity(probe)
          const perturbedLook = lookIdentityFromDescriptor(actual.descriptor)
          const perturbedHash = perturbedLook && fingerprintLook(perturbedLook)
          if (step.kind === 'lut3d' && declared.has(field.path)) {
            expect(perturbedHash, where).not.toBe(lookHash)
          } else {
            expect(perturbedHash, where).toBe(lookHash)
          }
          if (declared.has(field.path)) {
            visited.add(field.path)
            expect(actual.descriptor, where).not.toEqual(baseline.descriptor)
            expect(actual.fingerprint, where).not.toBe(baseline.fingerprint)
          } else {
            expect(actual, where).toEqual(baseline)
          }
        }
        field.owner[field.key] = field.value
      }
      expect(visited, step.kind).toEqual(declared)
      // A parametric look's table is its bake: engines may round it
      // differently, and no baked value enters its identity.
      if (step.kind === 'lut3d' && step.parametric) {
        for (const index of [0, step.data.length >> 1, step.data.length - 1]) {
          const value = step.data[index]
          step.data[index] = adjacentFloat(value, value > 0.5 ? -1 : 1, true)
          const actual = colorGraphIdentity(probe)
          expect(actual, `lut3d.data.${index}`).toEqual(baseline)
          step.data[index] = value
        }
      }
    }
  },
)
