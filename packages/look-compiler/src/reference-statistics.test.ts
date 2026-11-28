import {
  cielabToXyz,
  createRowBandProcessor,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import {
  colorGraphIdentity,
  lookSha256FromDescriptor,
} from '@lumaforge/render-engine/manifest'
import { expect, it, vi } from 'vitest'

import {
  copyLookTestSet,
  measureLookFidelity,
  renderLookReference,
  TEST_SET_CLASSES,
} from './index'
import { measurement, tableLook } from './testing/measurement'

vi.mock('@lumaforge/luma-color-runtime', async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import('@lumaforge/luma-color-runtime')>()
  return { ...runtime, cielabToXyz: vi.fn(runtime.cielabToXyz) }
})

it('generates the lattice and chart once across copying, rendering, measurement and parsing', async () => {
  vi.resetModules()
  const conversions = vi.mocked(cielabToXyz).mockClear()
  const api = await import('./index')
  const look = tableLook()
  const { encodedSrgb } = api.renderLookReference(look, 1)
  api.copyLookTestSet()
  const report = api.measureLookFidelity(measurement(look, 1, encodedSrgb))
  expect(api.parseLookFidelityReport(report).ok).toBe(true)
  expect(conversions).toHaveBeenCalledTimes(10 * 13 * 13 + 24)
})

it('renders the fixed set through the continuous neutral export graph at the requested strength', () => {
  const set = copyLookTestSet()
  const look = tableLook(undefined, 128 / 255)
  const reference = renderLookReference(look, 0.37)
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
    output: 'srgb-f64',
  }).processFloatRows(Float32Array.from(set.prophotoLinear), 1)
  const identity = colorGraphIdentity(graph)
  expect(reference.encodedSrgb).toEqual(authoritative)
  expect(reference.reference).toEqual({
    color_graph_fingerprint: identity.fingerprint,
    intensity: 0.37,
    rendition: 'sdr',
  })
  expect(reference.look_sha256).toBe(
    lookSha256FromDescriptor(identity.descriptor),
  )
  expect(reference.encodedSrgb).not.toEqual(
    renderLookReference(look, 1).encodedSrgb,
  )
  const report = measureLookFidelity(
    measurement(look, 0.37, reference.encodedSrgb),
  )
  expect(report.verdict).toBe('exact')
  expect(report.metric.space).toBe('cielab-d65-from-srgb')
  for (const { n, ...values } of [
    report.pipeline!.overall,
    ...Object.values(report.pipeline!.classes),
  ]) {
    expect(n).toBeGreaterThan(0)
    expect(values).toEqual({ p50: 0, p95: 0, p99: 0, max: 0, mean: 0 })
  }
})

it('recovers the continuous lightness difference of two constant display tables', () => {
  const look = tableLook(undefined, 128 / 255)
  const candidate = renderLookReference(tableLook(undefined, 130 / 255), 1)
  const report = measureLookFidelity(
    measurement(look, 1, candidate.encodedSrgb),
  )
  expect(report.look_sha256).not.toBe(candidate.look_sha256)
  // The table stores float32. For two neutrals only |L2 - L1| / SL remains.
  const lightness = (code: number) =>
    116 * ((Math.fround(code / 255) + 0.055) / 1.055) ** 0.8 - 16
  const l1 = lightness(128)
  const l2 = lightness(130)
  const offset = ((l1 + l2) / 2 - 50) ** 2
  const expected = (l2 - l1) / (1 + (0.015 * offset) / Math.sqrt(20 + offset))
  const stats = report.encoding!
  for (const { n, ...values } of [
    stats.overall,
    ...Object.values(stats.classes),
  ]) {
    expect(n).toBeGreaterThan(0)
    for (const statistic of Object.values(values))
      expect(statistic).toBeCloseTo(expected, 8)
  }
  expect(report.verdict).toBe('close')
})

it('uses nearest rank and counts an overlapping patch once overall', () => {
  const set = copyLookTestSet()
  const n = set.identity.sample_count
  const look = tableLook(undefined, 128 / 255)
  const reference = renderLookReference(look, 1).encodedSrgb
  const actual = reference.slice()
  const changed = n - Math.ceil(0.95 * n) + 1
  actual.fill(130 / 255, (n - changed) * 3)
  const stats = measureLookFidelity(measurement(look, 1, actual)).pipeline!
  expect(stats.overall.n).toBe(n)
  expect(stats.overall.p50).toBe(0)
  expect(stats.overall.p95).toBeCloseTo(stats.overall.max, 10)
  expect(stats.overall.p95).toBeGreaterThan(0.75)
  expect(stats.overall.p99).toBeCloseTo(stats.overall.max, 10)
  expect(stats.overall.mean).toBeCloseTo((stats.overall.max * changed) / n, 10)
  actual.set(reference)
  const patch = set.classes.colorchecker[1]
  actual.fill(130 / 255, 3 * patch, 3 * patch + 3)
  const single = measureLookFidelity(measurement(look, 1, actual)).pipeline!
  for (const group of [
    single.overall,
    single.classes.colorchecker,
    single.classes.skin,
  ])
    expect(group.mean).toBeCloseTo(group.max / group.n, 12)
  expect(single.classes.sky.max).toBe(0)
})

it('owns its samples and membership when a target overwrites every disposable buffer', () => {
  const look = tableLook()
  const copy = copyLookTestSet()
  const rendered = renderLookReference(look, 1)
  const input = measurement(look, 1, new Float64Array(copy.xyzD65.length))
  const before = measureLookFidelity(input)
  copy.xyzD65.fill(0)
  copy.prophotoLinear.fill(0)
  for (const group of TEST_SET_CLASSES) copy.classes[group].fill(0)
  rendered.encodedSrgb.fill(0)
  const after = measureLookFidelity(input)
  expect(after).toEqual(before)
  expect(after.verdict).toBe('refused')
  expect(after.pipeline!.overall.max).toBeCloseTo(100, 4)
  const next = copyLookTestSet()
  expect(next.xyzD65.some((value) => value !== 0)).toBe(true)
  expect(next.prophotoLinear.some((value) => value !== 0)).toBe(true)
  for (const group of TEST_SET_CLASSES)
    expect(next.classes[group]).not.toEqual(copy.classes[group])
  expect(
    renderLookReference(look, 1).encodedSrgb.some((value) => value > 0),
  ).toBe(true)
})

it('refuses invalid strength, an unsupported look, and invalid candidate bands', () => {
  const look = tableLook()
  for (const strength of [-0.1, Number.NaN, 1.1])
    expect(() => renderLookReference(look, strength)).toThrow('intensity')
  expect(() =>
    renderLookReference(
      { ...look, operator: { ...look.operator, size: 4 } },
      1,
    ),
  ).toThrow()
  const band = renderLookReference(look, 1).encodedSrgb
  expect(() =>
    measureLookFidelity(measurement(look, 1, band.subarray(3))),
  ).toThrow('triplet')
  for (const value of [Number.NaN, Infinity, -0.001, 1.001, 255]) {
    band[0] = value
    expect(() => measureLookFidelity(measurement(look, 1, band))).toThrow(
      '[0, 1]',
    )
  }
})
