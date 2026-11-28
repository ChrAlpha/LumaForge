import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import type { ColorTriplet } from '@lumaforge/luma-color-runtime'
import {
  createRowBandProcessor,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { FidelityStats, LookFidelityInput } from './index'
import {
  copyLookTestSet,
  measureLookFidelity,
  renderLookReference,
  TEST_SET_CLASSES,
} from './index'
import antipodeStats from './testing/antipode-stats.json'
import boundaryStats from './testing/boundary-stats.json'
import { measurement, spec, tableLook } from './testing/measurement'
import {
  INDEPENDENT_ROUNDING_PATTERNS,
  withIndependentMathRounding,
  withMathRounding,
} from './testing/rounding'

const bytes = readFileSync(new URL('./testing/boundary.rgb', import.meta.url))
const boundary = measurement(
  tableLook(undefined, 128 / 255),
  0.4977687240304954,
  Float64Array.from(bytes, (code) => code / 255),
)

function compareStats(
  actual: FidelityStats,
  expected: FidelityStats,
  tolerance = 1e-9,
) {
  for (const group of ['overall', ...TEST_SET_CLASSES] as const) {
    const a = group === 'overall' ? actual.overall : actual.classes[group]
    const b = group === 'overall' ? expected.overall : expected.classes[group]
    expect(a.n, group).toBe(b.n)
    for (const key of ['p50', 'p95', 'p99', 'max', 'mean'] as const)
      expect(Math.abs(a[key] - b[key]), `${group}.${key}`).toBeLessThanOrEqual(
        tolerance,
      )
  }
}

it('pins the stored RGB band and every continuous boundary statistic across JS engines', () => {
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(
    'd97198b7321e572ca0994d019e021e5d415a37a53790896ce4b1027a58170088',
  )
  const report = measureLookFidelity(boundary)
  expect(report.look_sha256).toBe(
    '562a69f03c800bf06be41729ce468df51d7da83942b9af3953f72dac808c0fe7',
  )
  expect(report.reference.color_graph_fingerprint).toBe(
    'a1e87053f487c96586c4361abe72109a33ee857a61b29ae69261dda00fc77a06',
  )
  expect(report.verdict).toBe('close')
  compareStats(report.encoding!, boundaryStats)
  compareStats(report.pipeline!, boundaryStats)
})

function modeledBands(look: LookFidelityInput['look']): LookFidelityInput {
  const intensity = 0.71
  const reference = renderLookReference(look, intensity).encodedSrgb
  // Two fixed, unrounded comparison bands. Hold them constant across the
  // rounding trials to isolate the reference executor and the metric.
  return {
    ...measurement(
      look,
      intensity,
      reference.map((value, i) => value * 0.96 + [0.01, 0.007, 0.029][i % 3]),
    ),
    pipeline: {
      encodedSrgb: reference.map(
        (value, i) => value * 0.93 + [0.06, 0.013, 0.054][i % 3],
      ),
      model: spec,
    },
  }
}

const fixtures: [string, LookFidelityInput][] = [
  [
    'scene-creative log',
    modeledBands(
      tableLook({
        role: 'scene-creative',
        inputProfile: 'sony-sgamut3cine-slog3',
        outputGamut: 's-gamut3-cine',
        outputTransfer: 's-log3',
        outputRange: 'full',
      }),
    ),
  ],
  ['display', modeledBands(tableLook())],
  [
    'SDR rendition of PQ output',
    modeledBands(
      tableLook({
        role: 'combined-look-output',
        inputProfile: 'panasonic-vgamut-vlog',
        outputGamut: 'rec2020',
        outputTransfer: 'pq',
        outputRange: 'full',
      }),
    ),
  ],
  ['byte-rounding boundary', boundary],
]

it.each(fixtures)(
  'measures %s across JS engine rounding and rounds the continuous band to export bytes',
  async (_name, input) => {
    const baseline = measureLookFidelity(input)
    const rows = Float32Array.from(copyLookTestSet().prophotoLinear)
    function checkExportBytes(reference: Float64Array) {
      const graph = resolveExportColorGraph({
        ...NEUTRAL_USER_COLOR_INTENT,
        look: input.look,
        intensity: input.intensity,
      })
      if (!graph.supported) throw new Error(graph.message)
      const bytes = createRowBandProcessor({
        graph,
        width: rows.length / 3,
        rowBandRows: 1,
      }).processFloatRows(rows, 1)
      expect(
        Uint8Array.from(reference, (value) => Math.round(255 * value)),
      ).toEqual(bytes)
    }
    checkExportBytes(
      renderLookReference(input.look, input.intensity).encodedSrgb,
    )
    for (const direction of [1, -1] as const) {
      const actual = await withMathRounding(direction, async () => {
        const api = await import('./index')
        checkExportBytes(
          api.renderLookReference(input.look, input.intensity).encodedSrgb,
        )
        return api.measureLookFidelity(input)
      })
      expect(actual.verdict).toBe(baseline.verdict)
      compareStats(actual.encoding!, baseline.encoding!)
      compareStats(actual.pipeline!, baseline.pipeline!)
    }
  },
)

const gateBytes = readFileSync(
  new URL('./testing/gate-fixture.json', import.meta.url),
)
const gate = JSON.parse(gateBytes.toString('utf8')) as {
  col: ColorTriplet
  candidate: ColorTriplet
  indices: number[]
  band: number[]
}
const gateInput = measurement(
  tableLook(undefined, gate.col),
  1,
  Float64Array.from(gate.band),
)

// Captured once from the Node 26 display-identity reference, with only sample
// 677 replaced. Some other reference channels differ by an ULP on Node 22.
const identityBytes = readFileSync(
  new URL('./testing/antipodal-identity.f64le', import.meta.url),
)
const view = new DataView(
  identityBytes.buffer,
  identityBytes.byteOffset,
  identityBytes.byteLength,
)
const identityBand = Float64Array.from(
  { length: view.byteLength / 8 },
  (_, i) => view.getFloat64(i * 8, true),
)
const identityInput = {
  ...measurement(tableLook(), 1, identityBand),
  encoding: null,
}

it('pins the same antipodal candidate bytes on every JS engine', () => {
  expect(createHash('sha256').update(gateBytes).digest('hex')).toBe(
    '92203cd4cfa230d2cde338ab3f87cf04c9ba2f0de6161b1477a0e82cd781d025',
  )
  expect(gate.col).toEqual([0.51, 0.52, 0.5])
  expect(gate.indices).toEqual(Array.from({ length: 43 }, (_, i) => i + 37))
  const reference = renderLookReference(gateInput.look, 1).encodedSrgb
  expect(gate.band).toHaveLength(reference.length)
  for (let i = 0; i < reference.length; i++) {
    const replaced = i >= 3 * 37 && i < 3 * 80
    if (replaced) expect(gate.band[i]).toBe(gate.candidate[i % 3])
    else
      expect(Math.abs(gate.band[i] - reference[i])).toBeLessThanOrEqual(1e-12)
  }

  expect(createHash('sha256').update(identityBytes).digest('hex')).toBe(
    '7515298ab14050e5247756b96bb9ad842efc9ced4e85941b63a46c4011eb5289',
  )
  const identityReference = renderLookReference(
    identityInput.look,
    1,
  ).encodedSrgb
  expect(identityBand).toHaveLength(identityReference.length)
  expect(Array.from(identityBand.subarray(677 * 3, 678 * 3))).toEqual([
    0.6, 0.45, 0.972353023569812,
  ])
  for (let i = 0; i < identityBand.length; i++) {
    if (i < 677 * 3 || i >= 678 * 3)
      expect(
        Math.abs(identityReference[i] - identityBand[i]),
      ).toBeLessThanOrEqual(1e-12)
  }
})

const antipodalFixtures = [
  [
    'constant display look at the refusal gate',
    gateInput,
    antipodeStats.sol,
    'approximate',
  ],
  [
    'display identity at sample 677',
    identityInput,
    antipodeStats.astra,
    'close',
  ],
] as const

it.each(antipodalFixtures)(
  'pins the %s antipodal statistics across JS engines',
  (_name, input, golden, verdict) => {
    const report = measureLookFidelity(input)
    expect(report.verdict).toBe(verdict)
    compareStats(report.pipeline!, golden, 1e-6)
    if (input.encoding) compareStats(report.encoding!, golden, 1e-6)
    else expect(report.encoding).toBeNull()
  },
)

describe('independent per-call JS engine rounding', () => {
  let measureSource: typeof measureLookFidelity
  beforeAll(async () => {
    // The production minifier rewrites Math.pow to **. Keep the built entry
    // for the baseline and goldens, and instrument the unminified executor.
    vi.resetModules()
    vi.doMock('@lumaforge/luma-color-runtime', () =>
      vi.importActual<typeof import('@lumaforge/luma-color-runtime')>(
        '../../luma-color-runtime/src/index.ts',
      ),
    )
    measureSource = (await import('./index')).measureLookFidelity
  })
  afterAll(() => {
    vi.doUnmock('@lumaforge/luma-color-runtime')
    vi.resetModules()
  })

  it.each([
    ...fixtures,
    ...antipodalFixtures.map(([name, input]): [string, LookFidelityInput] => [
      name,
      input,
    ]),
  ])(
    'reproduces %s under three independent JS engine patterns',
    async (_name, input) => {
      const baseline = measureLookFidelity(input)
      for (const pattern of INDEPENDENT_ROUNDING_PATTERNS) {
        const actual = await withIndependentMathRounding(pattern, () =>
          measureSource(input),
        )
        expect(actual.verdict).toBe(baseline.verdict)
        compareStats(actual.pipeline!, baseline.pipeline!, 1e-6)
        if (baseline.encoding)
          compareStats(actual.encoding!, baseline.encoding, 1e-6)
        else expect(actual.encoding).toBeNull()
      }
    },
  )
})
