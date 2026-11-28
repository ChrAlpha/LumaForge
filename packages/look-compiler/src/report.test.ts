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
  fidelityVerdict,
  formatFidelityVerdict,
  measureLookFidelity,
  parseLookFidelityReport,
  renderLookReference,
  TEST_SET_CLASSES,
} from './index'
import { measurement, spec, tableLook } from './testing/measurement'

const look = tableLook()
const reference = renderLookReference(look, 1)
const input = {
  ...measurement(look, 1, reference.encodedSrgb),
  artifact: { sha256: 'a'.repeat(64), byte_size: 80, filename: 'CHART.cube' },
}
const copy = { nodes: 'copied' } as const
const baseline = measureLookFidelity(input)
const exact = baseline.encoding!
const unverified: TargetModelRef = { ...spec, validation: 'unverified' }

// Model an independently sealed report for parser and reproduction tests.
function report(
  encoding: FidelityStats | null,
  pipeline: LookFidelityReport['pipeline'] = baseline.pipeline,
) {
  const { report_sha256: _hash, ...body } = baseline
  const wire = reseal({
    ...body,
    encoding,
    pipeline,
    verdict: fidelityVerdict(encoding, pipeline, copy),
  })
  const parsed = parseLookFidelityReport(wire)
  if (!parsed.ok) throw new Error(parsed.message)
  return parsed.report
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
    expect(
      fidelityVerdict(
        null,
        {
          ...changed(group, { [field]: limit }),
          model: spec,
        },
        copy,
      ),
    ).toBe(at)
    expect(
      fidelityVerdict(
        null,
        {
          ...changed(group, { [field]: limit + 0.001 }),
          model: spec,
        },
        copy,
      ),
    ).toBe(above)
  },
)

it('takes the worse layer and caps and labels an unverified pipeline', () => {
  const far = changed('overall', { p95: 7, p99: 7, max: 7 })
  expect(fidelityVerdict(far, { ...exact, model: spec }, copy)).toBe('refused')
  expect(fidelityVerdict(exact, { ...far, model: unverified }, copy)).toBe(
    'refused',
  )
  expect(fidelityVerdict(null, null, null)).toBe('refused')
  expect(
    fidelityVerdict(changed('sky', { p95: 12 }), baseline.pipeline, copy),
  ).toBe('exact')
  const encodingOnly = measureLookFidelity({ ...input, pipeline: null })
  expect(encodingOnly.encoding).toEqual(exact)
  expect(encodingOnly.verdict).toBe('refused')
  expect(parseLookFidelityReport(encodingOnly).ok).toBe(true)
  const { report_sha256: _digest, ...withoutPipeline } = encodingOnly
  for (const verdict of ['exact', 'close', 'approximate'] as const) {
    expect(
      parseLookFidelityReport(reseal({ ...withoutPipeline, verdict })).ok,
    ).toBe(false)
  }
  const capped = measureLookFidelity({
    ...input,
    pipeline: { encodedSrgb: reference.encodedSrgb, model: unverified },
  })
  expect(capped.verdict).toBe('close')
  expect(capped.labels).toEqual([
    'ideal-capture',
    'non-spec-pipeline',
    'model-unverified',
  ])
  expect(formatFidelityVerdict(capped)).toBe('close (model unverified)')
  for (const model of [
    spec,
    { ...spec, validation: 'measured' as const, evidence: 'chart campaign' },
  ]) {
    const verified = measureLookFidelity({
      ...input,
      encoding: null,
      pipeline: { encodedSrgb: reference.encodedSrgb, model },
    })
    const expected = model.validation === 'spec' ? 'exact' : 'close'
    expect(verified.verdict).toBe(expected)
    expect(formatFidelityVerdict(verified)).toBe(expected)
    expect(verified.labels).toContain('ideal-capture')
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
    reseal({ ...body, encoding: changed('overall', { mean: 1, max: 0 }) }),
    reseal({
      ...body,
      pipeline: { ...changed('sky', { mean: 1, max: 0 }), model: spec },
    }),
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

it('pins the side and width of the antipodal blend in the authenticated metric', () => {
  const { report_sha256: _hash, ...body } = baseline
  const { antipode_blend, antipode_blend_deg, ...standardFields } = body.metric
  expect(antipode_blend).toBe('linear-on-wrapped-side')
  expect(antipode_blend_deg).toBe(0.0001)
  for (const metric of [
    standardFields,
    { ...body.metric, antipode_blend: 'symmetric' },
    { ...body.metric, antipode_blend_deg: 0.001 },
  ]) {
    const edited = { ...body, metric }
    expect(
      parseLookFidelityReport({
        ...edited,
        report_sha256: canonicalDigest(edited),
      }).ok,
    ).toBe(false)
  }
})

it('records a refused measurement without artifact bytes and authenticates every option name', () => {
  const options = JSON.parse('{"__proto__":"test","grid":33,"full":true}')
  const refused = measureLookFidelity({
    ...input,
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

it('allows mean accumulation error up to 1e-9 and rejects infeasible means', () => {
  const { report_sha256: _hash, ...body } = baseline
  const borderline = reseal({
    ...body,
    encoding: changed('overall', { mean: 1e-9 }),
  })
  expect(parseLookFidelityReport(borderline).ok).toBe(true)
  for (const mean of [-1e-12, 1.000001e-9, 1]) {
    const impossible = reseal({
      ...body,
      encoding: changed('overall', { mean }),
    })
    expect(parseLookFidelityReport(impossible).ok).toBe(false)
  }
})

function grayTail(value: number): FidelityStats {
  // Exactly three of the 37 non-chart neutral steps differ. For gray n=43
  // these occupy p95..max. For overall n=847 only the maximum changes rank.
  const gray = exact.classes.gray
  return {
    overall: {
      ...exact.overall,
      max: value,
      mean: (3 * value) / exact.overall.n,
    },
    classes: {
      ...exact.classes,
      gray: {
        ...gray,
        p95: value,
        p99: value,
        max: value,
        mean: (3 * value) / gray.n,
      },
    },
  }
}

function uniform(value: number): FidelityStats {
  const stat = ({ n }: FidelityStat) => ({
    n,
    p50: value,
    p95: value,
    p99: value,
    max: value,
    mean: value,
  })
  const classes = { ...exact.classes }
  for (const group of TEST_SET_CLASSES)
    classes[group] = stat(exact.classes[group])
  return { overall: stat(exact.overall), classes }
}

it('accepts numerical reproduction across versions, describes borderline gates, and prioritizes mismatches', () => {
  const a = report(grayTail(0.49))
  const b = report(grayTail(0.51))
  expect(a.verdict).toBe('exact')
  expect(b.verdict).toBe('close')
  expect(checkFidelityReproduction(a, b)).toEqual({
    status: 'borderline',
    mismatches: [],
    borderline: ['encoding.classes.gray.p95', 'verdict'],
  })
  expect(checkFidelityReproduction(a, report(grayTail(0.48))).status).toBe(
    'borderline',
  )
  expect(checkFidelityReproduction(a, report(grayTail(0.52))).status).toBe(
    'mismatch',
  )
  const { report_sha256: _hash, ...body } = baseline
  const compatible = reseal({
    ...body,
    environment: { ...body.environment, render_engine: '0.3.0' },
  })
  expect(checkFidelityReproduction(baseline, compatible).status).toBe('match')
  expect(
    checkFidelityReproduction(baseline, report(uniform(0.02))).status,
  ).toBe('match')
  expect(
    checkFidelityReproduction(baseline, report(uniform(0.021))),
  ).toMatchObject({
    status: 'mismatch',
    mismatches: expect.arrayContaining(['encoding.classes.sky.mean']),
  })
  expect(
    checkFidelityReproduction(
      baseline,
      report(null, { ...exact, model: spec }),
    ),
  ).toMatchObject({
    status: 'mismatch',
    mismatches: ['encoding'],
  })
  expect(
    checkFidelityReproduction(a, { ...b, artifact: null }).mismatches,
  ).toContain('artifact')
  expect(
    checkFidelityReproduction(baseline, { ...baseline, verdict: 'close' })
      .mismatches,
  ).toContain('verdict')
})

it('uses typed exact eligibility when diagnostic labels change', () => {
  const report = measureLookFidelity({
    ...input,
    exact_eligibility: {
      nodes: 'resampled',
      source_grid: 17,
      artifact_grid: 33,
    },
  })
  expect(report.verdict).toBe('close')
  expect(report.labels).toContain('resampled-17-to-33')
  expect(
    fidelityVerdict(report.encoding, report.pipeline, { nodes: 'copied' }),
  ).toBe('exact')
  const { report_sha256: _hash, ...body } = report
  expect(
    parseLookFidelityReport(reseal({ ...body, verdict: 'exact' })).ok,
  ).toBe(false)
})
