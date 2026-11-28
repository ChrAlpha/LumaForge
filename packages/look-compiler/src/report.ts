import { version as colorRuntimeVersion } from '../../luma-color-runtime/package.json'
import { version as engineVersion } from '../../render-engine/package.json'
import { version as compilerVersion } from '../package.json'
import { canonicalDigest } from './canonical-digest'
import type { LookFidelityReport } from './report-schema'
import { METRIC, reportSchema } from './report-schema'
import { generateLookTestSet, TEST_SET_CLASSES } from './test-set'
import { fidelityVerdict } from './verdict'

type ReportInput = Pick<
  LookFidelityReport,
  'artifact' | 'target' | 'encoding' | 'pipeline'
> & {
  readonly reference: Pick<
    LookFidelityReport,
    'reference' | 'look_sha256' | 'test_set'
  >
  readonly labels?: readonly string[]
}

function requiredLabels(pipeline: LookFidelityReport['pipeline']): string[] {
  return pipeline?.model.validation === 'unverified'
    ? ['ideal-capture', 'model-unverified']
    : ['ideal-capture']
}

export function createLookFidelityReport(
  input: ReportInput,
): LookFidelityReport {
  const { reference, look_sha256, test_set } = input.reference
  const report = {
    schema: 'lumaforge.look-fidelity.v1' as const,
    look_sha256,
    artifact: input.artifact,
    target: input.target,
    test_set,
    metric: METRIC,
    reference,
    encoding: input.encoding,
    pipeline: input.pipeline,
    verdict: fidelityVerdict(input.encoding, input.pipeline),
    thresholds_version: 1 as const,
    labels: [
      ...new Set([...(input.labels ?? []), ...requiredLabels(input.pipeline)]),
    ],
    environment: {
      look_compiler: compilerVersion,
      luma_color_runtime: colorRuntimeVersion,
      render_engine: engineVersion,
    },
  }
  return readReport({ ...report, report_sha256: canonicalDigest(report) })
}

function readReport(value: unknown): LookFidelityReport {
  const report = reportSchema.parse(value)
  const set = generateLookTestSet()
  if (
    report.test_set.definition_sha256 !== set.identity.definition_sha256 ||
    report.test_set.sample_count !== set.identity.sample_count
  )
    throw new Error('The test set does not match its v1 declaration.')
  for (const layer of [report.encoding, report.pipeline]) {
    if (
      layer &&
      (layer.overall.n !== set.identity.sample_count ||
        TEST_SET_CLASSES.some(
          (group) => layer.classes[group].n !== set.classes[group].length,
        ))
    )
      throw new Error('Layer counts must match the test-set membership.')
  }
  if (report.verdict !== fidelityVerdict(report.encoding, report.pipeline))
    throw new Error('The verdict does not match the layer measurements.')
  if (
    !requiredLabels(report.pipeline).every((label) =>
      report.labels.includes(label),
    )
  )
    throw new Error('The report must label its model assumptions.')
  return report
}

export function parseLookFidelityReport(
  value: unknown,
):
  | { readonly ok: true; readonly report: LookFidelityReport }
  | { readonly ok: false; readonly message: string } {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Expected a look fidelity report object.')
    const { report_sha256, ...body } = value as Record<string, unknown>
    if (report_sha256 !== canonicalDigest(body))
      throw new Error('Fidelity report SHA-256 mismatch.')
    return { ok: true, report: readReport(value) }
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : 'Invalid look fidelity report.',
    }
  }
}
