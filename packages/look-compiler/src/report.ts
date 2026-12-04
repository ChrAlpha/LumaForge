import type { Look } from '@lumaforge/luma-color-runtime'

import { version as colorRuntimeVersion } from '../../luma-color-runtime/package.json'
import { version as engineVersion } from '../../render-engine/package.json'
import { version as compilerVersion } from '../package.json'
import { canonicalDigest } from './canonical-digest'
import type { TargetModelRef } from './fidelity-layer'
import type { LookReference } from './reference'
import { renderLookReference } from './reference'
import type { LookFidelityReport } from './report-schema'
import { METRIC, reportSchema } from './report-schema'
import { measureBand } from './statistics'
import { classSampleCount, TEST_SET_CLASSES, testSetIdentity } from './test-set'
import { fidelityVerdict } from './verdict'

export type LookFidelityInput = Pick<
  LookFidelityReport,
  'target' | 'artifact' | 'exact_eligibility'
> & {
  readonly look: Look
  readonly intensity: number
  /** Each candidate is normalized encoded sRGB in canonical sample order. */
  readonly encoding: Float64Array | null
  readonly pipeline: {
    readonly encodedSrgb: Float64Array
    readonly model: TargetModelRef
  } | null
  readonly labels?: readonly string[]
}

function requiredLabels(
  pipeline: LookFidelityReport['pipeline'],
  eligibility: LookFidelityReport['exact_eligibility'],
): string[] {
  const labels = ['ideal-capture']
  if (pipeline && pipeline.model.validation !== 'spec')
    labels.push('non-spec-pipeline')
  if (pipeline?.model.validation === 'unverified')
    labels.push('model-unverified')
  if (eligibility?.nodes === 'different') labels.push('nodes-differ-from-look')
  if (eligibility?.nodes === 'resampled')
    labels.push(
      `resampled-${eligibility.source_grid}-to-${eligibility.artifact_grid}`,
    )
  return labels
}

/** Measure both candidate layers against one authoritative, privately rendered reference. */
export function measureLookFidelity(
  input: LookFidelityInput,
): LookFidelityReport {
  return measureAgainstReference(
    renderLookReference(input.look, input.intensity),
    input,
  )
}

/** Measure candidate layers against the reference rendered for their look and intensity. */
export function measureAgainstReference(
  { reference, look_sha256, test_set, encodedSrgb }: LookReference,
  input: Omit<LookFidelityInput, 'look' | 'intensity'>,
): LookFidelityReport {
  const encoding = input.encoding && measureBand(encodedSrgb, input.encoding)
  const pipeline = input.pipeline && {
    ...measureBand(encodedSrgb, input.pipeline.encodedSrgb),
    model: input.pipeline.model,
  }
  const report = {
    schema: 'lumaforge.look-fidelity.v1' as const,
    look_sha256,
    artifact: input.artifact,
    target: input.target,
    test_set,
    metric: METRIC,
    reference,
    encoding,
    pipeline,
    exact_eligibility: input.exact_eligibility,
    verdict: fidelityVerdict(encoding, pipeline, input.exact_eligibility),
    thresholds_version: 1 as const,
    labels: [
      ...new Set([
        ...(input.labels ?? []),
        ...requiredLabels(pipeline, input.exact_eligibility),
      ]),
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
  if (
    report.test_set.definition_sha256 !== testSetIdentity.definition_sha256 ||
    report.test_set.sample_count !== testSetIdentity.sample_count
  )
    throw new Error('The test set does not match its v1 declaration.')
  for (const layer of [report.encoding, report.pipeline]) {
    if (
      layer &&
      (layer.overall.n !== testSetIdentity.sample_count ||
        TEST_SET_CLASSES.some(
          (group) => layer.classes[group].n !== classSampleCount(group),
        ))
    )
      throw new Error('Layer counts must match the test-set membership.')
  }
  if (
    !requiredLabels(report.pipeline, report.exact_eligibility).every((label) =>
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
