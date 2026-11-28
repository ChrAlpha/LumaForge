import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import {
  createRowBandProcessor,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { expect, it } from 'vitest'

import type { FidelityStats, LookFidelityInput } from './index'
import {
  copyLookTestSet,
  measureLookFidelity,
  renderLookReference,
  TEST_SET_CLASSES,
} from './index'
import boundaryStats from './testing/boundary-stats.json'
import { measurement, spec, tableLook } from './testing/measurement'
import { withMathRounding } from './testing/rounding'

const bytes = readFileSync(new URL('./testing/boundary.rgb', import.meta.url))
const boundary = measurement(
  tableLook(undefined, 128),
  0.4977687240304954,
  Float64Array.from(bytes, (code) => code / 255),
)

function compareStats(actual: FidelityStats, expected: FidelityStats) {
  for (const group of ['overall', ...TEST_SET_CLASSES] as const) {
    const a = group === 'overall' ? actual.overall : actual.classes[group]
    const b = group === 'overall' ? expected.overall : expected.classes[group]
    expect(a.n, group).toBe(b.n)
    for (const key of ['p50', 'p95', 'p99', 'max', 'mean'] as const)
      expect(Math.abs(a[key] - b[key]), `${group}.${key}`).toBeLessThanOrEqual(
        1e-9,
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
