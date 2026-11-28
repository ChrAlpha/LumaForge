import {
  createTableLook,
  generateIdentityLUT,
} from '@lumaforge/luma-color-runtime'
import { expect, it } from 'vitest'

import { canonicalDigest } from './canonical-digest'
import type {
  FidelityStat,
  FidelityStats,
  LookFidelityReport,
  TargetModelRef,
} from './index'
import {
  checkFidelityReproduction,
  createLookFidelityReport,
  fidelityVerdict,
  formatFidelityVerdict,
  generateLookTestSet,
  measureFidelity,
  parseLookFidelityReport,
  renderLookReference,
} from './index'

const set = generateLookTestSet()
const table = createTableLook(generateIdentityLUT(17), {
  role: 'display-look',
  inputProfile: 'display-srgb',
})
if (!table.ok) throw new Error(table.issues[0].message)
const reference = renderLookReference(table.look, 1, set)
const exact = measureFidelity(set, reference.rgb8, reference.rgb8)
const spec: TargetModelRef = { id: 'ideal-log', version: 1, validation: 'spec' }
const unverified: TargetModelRef = { ...spec, validation: 'unverified' }
function report(
  encoding: FidelityStats | null,
  pipeline: LookFidelityReport['pipeline'] = null,
) {
  return createLookFidelityReport({
    reference,
    artifact: { sha256: 'a'.repeat(64), byte_size: 80, filename: 'CHART.cube' },
    target: { id: 'panasonic-lumix-cube', version: 1, options: { size: 33 } },
    encoding,
    pipeline,
  })
}

function changed(
  group: 'overall' | 'gray' | 'skin' | 'sky',
  fields: Partial<FidelityStat>,
): FidelityStats {
  if (group === 'overall')
    return { ...exact, overall: { ...exact.overall, ...fields } }
  return {
    ...exact,
    classes: {
      ...exact.classes,
      [group]: { ...exact.classes[group], ...fields },
    },
  }
}

// One synthetic variable changes at a time to identify every gate and its inclusive boundary.
it.each([
  ['overall', 'p50', 0.25, 'exact', 'close'],
  ['overall', 'p95', 0.5, 'exact', 'close'],
  ['overall', 'max', 1.5, 'exact', 'close'],
  ['gray', 'p95', 0.5, 'exact', 'close'],
  ['skin', 'p95', 0.5, 'exact', 'close'],
  ['overall', 'p50', 1, 'close', 'approximate'],
  ['overall', 'p95', 2, 'close', 'approximate'],
  ['gray', 'p95', 1.5, 'close', 'approximate'],
  ['skin', 'p95', 2, 'close', 'approximate'],
  ['overall', 'p50', 2.5, 'approximate', 'refused'],
  ['overall', 'p95', 6, 'approximate', 'refused'],
  ['gray', 'p95', 4, 'approximate', 'refused'],
  ['skin', 'p95', 5, 'approximate', 'refused'],
] as const)(
  '%s %s at %d qualifies as %s and just above is %s',
  (group, field, limit, at, above) => {
    expect(fidelityVerdict(changed(group, { [field]: limit }), null)).toBe(at)
    expect(
      fidelityVerdict(changed(group, { [field]: limit + 0.001 }), null),
    ).toBe(above)
  },
)

it('takes the worse layer and caps and labels an unverified pipeline', () => {
  const far = changed('overall', { p95: 7, p99: 7, max: 7 })
  expect(fidelityVerdict(far, { ...exact, model: spec })).toBe('refused')
  expect(fidelityVerdict(exact, { ...far, model: unverified })).toBe('refused')
  expect(fidelityVerdict(null, null)).toBe('refused')
  expect(fidelityVerdict(changed('sky', { p95: 12 }), null)).toBe('exact')
  const capped = report(exact, { ...exact, model: unverified })
  expect(capped.verdict).toBe('close')
  expect(capped.labels).toEqual(['ideal-capture', 'model-unverified'])
  expect(formatFidelityVerdict(capped)).toBe('close (model unverified)')
  for (const model of [
    spec,
    { ...spec, validation: 'measured' as const, evidence: 'chart campaign' },
  ]) {
    const verified = report(null, { ...exact, model })
    expect(verified.verdict).toBe('exact')
    expect(formatFidelityVerdict(verified)).toBe('exact')
    expect(verified.labels).toEqual(['ideal-capture'])
  }
})

function reseal(body: Omit<LookFidelityReport, 'report_sha256'>) {
  return { ...body, report_sha256: canonicalDigest(body) }
}

it('authenticates the entire report and checks its v1 measurement contract', () => {
  const original = report(exact, { ...exact, model: spec })
  const { report_sha256, ...body } = original
  expect(report_sha256).toMatch(/^[a-f0-9]{64}$/)
  expect(canonicalDigest(body)).toBe(report_sha256)
  expect(parseLookFidelityReport(JSON.parse(JSON.stringify(original)))).toEqual(
    { ok: true, report: original },
  )
  expect(
    parseLookFidelityReport({
      ...original,
      labels: ['ideal-capture', 'resampled'],
    }),
  ).toMatchObject({ ok: false, message: expect.stringContaining('SHA-256') })
  expect(parseLookFidelityReport({ ...original, extra: 7 }).ok).toBe(false)
  for (const value of [
    {},
    null,
    { ...body, report_sha256: '' },
    reseal({ ...body, verdict: 'refused' }),
    reseal({ ...body, labels: [] }),
    reseal({ ...body, test_set: { ...body.test_set, sample_count: 5 } }),
    reseal({ ...body, encoding: changed('gray', { n: 41 }) }),
    reseal({ ...body, pipeline: { ...exact, model: unverified } }),
    reseal({
      ...body,
      pipeline: { ...exact, model: { ...spec, validation: 'measured' } },
    }),
  ])
    expect(parseLookFidelityReport(value).ok).toBe(false)
})

it('records a refused measurement without artifact bytes and authenticates every option name', () => {
  const options = JSON.parse('{"__proto__":"test","grid":33,"full":true}')
  const refused = createLookFidelityReport({
    reference,
    artifact: null,
    encoding: null,
    pipeline: null,
    target: { id: 'adobe-rgbtable-xmp', version: 1, options },
  })
  expect(refused.verdict).toBe('refused')
  expect(Object.entries(refused.target.options)).toEqual(
    Object.entries(options),
  )
  expect(parseLookFidelityReport(JSON.parse(JSON.stringify(refused)))).toEqual({
    ok: true,
    report: refused,
  })
})

it('accepts numerical reproduction across versions, describes borderline gates, and prioritizes mismatches', () => {
  const statsAt = (p: number) => changed('gray', { p95: p, p99: p, max: p })
  const a = report(statsAt(0.49))
  const b = report(statsAt(0.51))
  expect(a.verdict).toBe('exact')
  expect(b.verdict).toBe('close')
  expect(checkFidelityReproduction(a, b)).toEqual({
    status: 'borderline',
    mismatches: [],
    borderline: ['encoding.classes.gray.p95', 'verdict'],
  })
  expect(checkFidelityReproduction(a, report(statsAt(0.48))).status).toBe(
    'borderline',
  )
  expect(checkFidelityReproduction(a, report(statsAt(0.52))).status).toBe(
    'mismatch',
  )
  const baseline = report(exact)
  const { report_sha256: _hash, ...body } = baseline
  const compatible = reseal({
    ...body,
    environment: { ...body.environment, render_engine: '0.3.0' },
  })
  expect(checkFidelityReproduction(baseline, compatible).status).toBe('match')
  expect(
    checkFidelityReproduction(baseline, report(changed('sky', { mean: 0.02 })))
      .status,
  ).toBe('match')
  expect(
    checkFidelityReproduction(
      baseline,
      report(changed('sky', { mean: 0.021 })),
    ),
  ).toMatchObject({
    status: 'mismatch',
    mismatches: ['encoding.classes.sky.mean'],
  })
  expect(
    checkFidelityReproduction(
      baseline,
      report(null, { ...exact, model: spec }),
    ),
  ).toMatchObject({
    status: 'mismatch',
    mismatches: ['encoding', 'pipeline'],
  })
  expect(
    checkFidelityReproduction(a, { ...b, artifact: null }).mismatches,
  ).toContain('artifact')
  expect(
    checkFidelityReproduction(baseline, { ...baseline, verdict: 'close' })
      .mismatches,
  ).toContain('verdict')
})
