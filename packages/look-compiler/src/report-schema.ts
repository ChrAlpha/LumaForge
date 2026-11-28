import {
  CIEDE2000_ANTIPODE_BLEND_DEG,
  LOOK_INTENSITY_BOUNDS,
} from '@lumaforge/luma-color-runtime'
import { z } from 'zod'

import {
  exactEligibilitySchema,
  pipelineSchema,
  statsSchema,
} from './fidelity-layer'
import { TEST_SET_DEFINITION } from './test-set-definition'
import { fidelityVerdict, VERDICTS } from './verdict'

export const METRIC = Object.freeze({
  id: 'ciede2000',
  kL: 1,
  kC: 1,
  kH: 1,
  space: 'cielab-d65-from-srgb',
  percentile: 'nearest-rank',
  antipode_blend: 'linear-on-wrapped-side',
  antipode_blend_deg: CIEDE2000_ANTIPODE_BLEND_DEG,
} as const)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const name = z.string().min(1)
const count = z.int().positive()
const optionValue = z.union([z.string(), z.number(), z.boolean()])
// Every JSON option name contributes to identity, including "__proto__".
// Object.fromEntries preserves such names as ordinary own properties.
const optionsSchema = z.preprocess(
  (value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value)
      : undefined,
  z
    .array(z.tuple([z.string(), optionValue]))
    .transform((entries) => Object.freeze(Object.fromEntries(entries))),
)

export const reportSchema = z
  .strictObject({
    schema: z.literal('lumaforge.look-fidelity.v1'),
    look_sha256: sha256,
    artifact: z
      .strictObject({
        sha256,
        byte_size: z.int().nonnegative(),
        filename: name,
      })
      .readonly()
      .nullable(),
    target: z
      .strictObject({
        id: z.enum([
          'panasonic-lumix-cube',
          'adobe-rgbtable-xmp',
          'nikon-np3',
          'capture-one-icc',
          'canon-pf3',
        ]),
        version: count,
        options: optionsSchema,
      })
      .readonly(),
    test_set: z
      .strictObject({
        id: z.literal(TEST_SET_DEFINITION.id),
        version: z.literal(TEST_SET_DEFINITION.version),
        definition_sha256: sha256,
        sample_count: count,
      })
      .readonly(),
    metric: z
      .strictObject({
        id: z.literal(METRIC.id),
        kL: z.literal(METRIC.kL),
        kC: z.literal(METRIC.kC),
        kH: z.literal(METRIC.kH),
        space: z.literal(METRIC.space),
        percentile: z.literal(METRIC.percentile),
        antipode_blend: z.literal(METRIC.antipode_blend),
        antipode_blend_deg: z.literal(METRIC.antipode_blend_deg),
      })
      .readonly(),
    reference: z
      .strictObject({
        color_graph_fingerprint: sha256,
        intensity: z
          .number()
          .min(LOOK_INTENSITY_BOUNDS.min)
          .max(LOOK_INTENSITY_BOUNDS.max),
        rendition: z.literal('sdr'),
      })
      .readonly(),
    exact_eligibility: exactEligibilitySchema.nullable(),
    encoding: statsSchema.readonly().nullable(),
    pipeline: pipelineSchema.nullable(),
    verdict: z.enum(VERDICTS),
    thresholds_version: z.literal(1),
    labels: z.array(name).readonly(),
    environment: z
      .strictObject({
        look_compiler: name,
        luma_color_runtime: name,
        render_engine: name,
      })
      .readonly(),
    report_sha256: sha256,
  })
  .refine(
    (report) =>
      report.verdict ===
      fidelityVerdict(
        report.encoding,
        report.pipeline,
        report.exact_eligibility,
      ),
    {
      path: ['verdict'],
      message: 'The verdict does not match the layer measurements.',
    },
  )
  .readonly()

export type LookFidelityReport = z.infer<typeof reportSchema>

export type CompileTargetId = LookFidelityReport['target']['id']
