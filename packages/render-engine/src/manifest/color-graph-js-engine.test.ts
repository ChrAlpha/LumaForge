// @vitest-environment node
import type {
  ColorGraphIntentInput,
  LUTData,
} from '@lumaforge/luma-color-runtime'
import {
  generateIdentityLUT,
  getLUTColorProfile,
  normalizeColorGraphIntent,
  resolveExportColorGraph,
  toLUTData,
} from '@lumaforge/luma-color-runtime'
import { expect, it, vi } from 'vitest'

import { colorGraphIdentity } from './color-graph-descriptor'

/** The adjacent IEEE 754 binary64 in the requested direction. */
function adjacentFloat(value: number, direction: 1 | -1): number {
  if (!Number.isFinite(value)) return value
  if (value === 0) return direction * Number.MIN_VALUE
  const bits = new DataView(new ArrayBuffer(8))
  bits.setFloat64(0, value)
  const delta = BigInt(value > 0 ? direction : -direction)
  bits.setBigUint64(0, bits.getBigUint64(0) + delta)
  return bits.getFloat64(0)
}

function withPerturbedMath<T>(direction: 1 | -1, run: () => T): T {
  const approximated = [
    'pow',
    'exp',
    'expm1',
    'log',
    'log1p',
    'log2',
    'log10',
    'cbrt',
    'hypot',
    'cos',
    'sin',
    'tan',
    'acos',
    'asin',
    'atan',
    'atan2',
    'cosh',
    'sinh',
    'tanh',
    'acosh',
    'asinh',
    'atanh',
  ] as const
  try {
    for (const name of approximated) {
      const original: (...args: number[]) => number = Math[name]
      vi.spyOn(Math, name).mockImplementation((...args: number[]) =>
        adjacentFloat(original(...args), direction),
      )
    }
    return run()
  } finally {
    vi.restoreAllMocks()
  }
}

const logLut: LUTData = {
  ...toLUTData(generateIdentityLUT(17)),
  profileResolution: {
    kind: 'confirmed',
    confidence: 'user',
    profile: {
      ...getLUTColorProfile('panasonic-vgamut-vlog')!,
      role: 'technical-output',
      outputGamut: 'display-p3',
      outputTransfer: 'srgb',
      outputRange: 'full',
    },
  },
}

const cases: {
  name: string
  intent?: ColorGraphIntentInput
  lut?: LUTData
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
  { name: 'a nonzero recorded RAW exposure', rawEv: -0.25 },
]

it.each(cases)(
  'preserves the descriptor and fingerprint for $name across JS engine approximations',
  ({ intent, lut = null, rawEv = 0 }) => {
    const build = () => {
      // The runtime bundle can compile Math.pow to **. Supply the multiplier
      // through the RAW exposure input so the perturbation reaches the graph.
      const multiplier = Math.pow(2, rawEv)
      const graph = resolveExportColorGraph({
        ...normalizeColorGraphIntent(
          { ...intent, styleKind: lut ? 'custom' : 'none' },
          { defaultIntensity: 1 },
        ),
        lut,
        rawRenderExposure: { ev: rawEv, multiplier, source: 'dng-baseline' },
      })
      if (!graph.supported) throw new Error(graph.message)
      return { multiplier, identity: colorGraphIdentity(graph) }
    }
    const expected = build()
    for (const direction of [1, -1] as const) {
      const actual = withPerturbedMath(direction, build)
      expect(actual.multiplier).toBe(
        adjacentFloat(expected.multiplier, direction),
      )
      expect(actual.identity).toEqual(expected.identity)
    }
  },
)
