import {
  createRowBandProcessor,
  createTableLook,
  generateIdentityLUT,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import {
  colorGraphIdentity,
  lookSha256FromDescriptor,
} from '@lumaforge/render-engine/manifest'
import { expect, it } from 'vitest'

import {
  fidelityVerdict,
  generateLookTestSet,
  measureFidelity,
  renderLookReference,
} from './index'

const set = generateLookTestSet()

function grayTable(code: number) {
  const table = generateIdentityLUT(17)
  table.data.fill(code / 255)
  const result = createTableLook(table, {
    role: 'display-look',
    inputProfile: 'display-srgb',
  })
  if (!result.ok) throw new Error(result.issues[0].message)
  return result.look
}

it('returns the SDR band and fingerprint of the neutral export graph at the requested strength', () => {
  const look = grayTable(128)
  const reference = renderLookReference(look, 0.37, set)
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    rawRenderExposure: { ev: 0, multiplier: 1, source: 'identity' },
    look,
    intensity: 0.37,
  })
  if (!graph.supported) throw new Error(graph.message)
  const authoritative = createRowBandProcessor({
    width: set.identity.sample_count,
    rowBandRows: 1,
    graph,
  }).processFloatRows(Float32Array.from(set.prophotoLinear), 1)
  const identity = colorGraphIdentity(graph)
  expect(reference.rgb8).toEqual(authoritative)
  expect(reference.reference).toEqual({
    color_graph_fingerprint: identity.fingerprint,
    intensity: 0.37,
    rendition: 'sdr',
  })
  expect(reference.look_sha256).toBe(
    lookSha256FromDescriptor(identity.descriptor),
  )
  expect(reference.rgb8).not.toEqual(renderLookReference(look, 1, set).rgb8)
  const stats = measureFidelity(
    set,
    reference.rgb8,
    renderLookReference(look, 0.37, set).rgb8,
  )
  for (const { n, ...values } of [
    stats.overall,
    ...Object.values(stats.classes),
  ]) {
    expect(n).toBeGreaterThan(0)
    expect(values).toEqual({ p50: 0, p95: 0, p99: 0, max: 0, mean: 0 })
  }
  expect(
    fidelityVerdict(stats, {
      ...stats,
      model: { id: 'identity', version: 1, validation: 'spec' },
    }),
  ).toBe('exact')
})

it('recovers the known CIEDE2000 offset of a perturbed table in every class', () => {
  const left = renderLookReference(grayTable(128), 1, set)
  const right = renderLookReference(grayTable(130), 1, set)
  expect(new Set(left.rgb8)).toEqual(new Set([128]))
  expect(new Set(right.rgb8)).toEqual(new Set([130]))
  expect(left.look_sha256).not.toBe(right.look_sha256)
  const stats = measureFidelity(set, left.rgb8, right.rgb8)
  // For two neutrals only the lightness term remains: |L2 - L1| / SL.
  const neutralDelta = 0.7529775792
  for (const { n, ...values } of [
    stats.overall,
    ...Object.values(stats.classes),
  ]) {
    expect(n).toBeGreaterThan(0)
    for (const statistic of Object.values(values))
      expect(statistic).toBeCloseTo(neutralDelta, 8)
  }
  expect(fidelityVerdict(stats, null)).toBe('close')
})

it('uses nearest rank for p50, p95, p99 and counts an overlapping patch once overall', () => {
  const n = set.identity.sample_count
  const reference = new Uint8Array(n * 3).fill(128)
  const actual = reference.slice()
  // Exactly ceil(0.95*n) - 1 unchanged samples. The next sample determines p95.
  const changed = n - Math.ceil(0.95 * n) + 1
  actual.fill(130, (n - changed) * 3)
  const stats = measureFidelity(set, reference, actual)
  expect(stats.overall.n).toBe(n)
  expect(stats.overall.p50).toBe(0)
  expect(stats.overall.p95).toBeCloseTo(0.7529775792, 8)
  expect(stats.overall.p99).toBe(stats.overall.max)
  expect(stats.overall.mean).toBeCloseTo((stats.overall.max * changed) / n, 12)

  actual.fill(128)
  const patch = set.classes.colorchecker[1]
  actual.fill(130, 3 * patch, 3 * patch + 3)
  const single = measureFidelity(set, reference, actual)
  for (const group of [
    single.overall,
    single.classes.colorchecker,
    single.classes.skin,
  ])
    expect(group.mean).toBeCloseTo(group.max / group.n, 12)
  expect(single.classes.sky.max).toBe(0)
  expect(() => measureFidelity(set, reference.subarray(3), actual)).toThrow(
    'triplet',
  )
  expect(() => measureFidelity(set, reference, actual.subarray(3))).toThrow(
    'triplet',
  )
})

it('refuses invalid look strength or a look the export graph cannot execute', () => {
  const look = grayTable(128)
  for (const strength of [-0.1, Number.NaN, 1.1])
    expect(() => renderLookReference(look, strength, set)).toThrow('intensity')
  expect(() =>
    renderLookReference(
      { ...look, operator: { ...look.operator, size: 4 } },
      1,
      set,
    ),
  ).toThrow()
})
