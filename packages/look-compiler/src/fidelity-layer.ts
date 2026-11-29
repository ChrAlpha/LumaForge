import { z } from 'zod'

import { TEST_SET_CLASSES } from './test-set'

const difference = z.number().nonnegative()
const statSchema = z
  .strictObject({
    n: z.int().positive(),
    p50: difference,
    p95: difference,
    p99: difference,
    max: difference,
    mean: difference,
  })
  .refine(
    (s) => s.p50 <= s.p95 && s.p95 <= s.p99 && s.p99 <= s.max,
    'Percentiles must be ordered.',
  )
  .refine(
    (s) => s.mean <= s.max + 1e-9,
    'The mean must not exceed the maximum beyond accumulation error.',
  )
  .readonly()
export type FidelityStat = z.infer<typeof statSchema>

export const statsSchema = z.strictObject({
  overall: statSchema,
  classes: z.record(z.enum(TEST_SET_CLASSES), statSchema).readonly(),
})
export type FidelityStats = Readonly<z.infer<typeof statsSchema>>

const modelSchema = z
  .strictObject({
    id: z.string().min(1),
    version: z.int().positive(),
    validation: z.enum(['spec', 'measured', 'unverified']),
    evidence: z.string().min(1).optional(),
  })
  .refine(
    (model) => model.validation !== 'measured' || model.evidence !== undefined,
    'A measured model must identify its evidence.',
  )
  .readonly()
export type TargetModelRef = z.infer<typeof modelSchema>

export const exactEligibilitySchema = z
  .discriminatedUnion('nodes', [
    z.strictObject({ nodes: z.literal('copied') }),
    z.strictObject({ nodes: z.literal('different') }),
    z.strictObject({
      nodes: z.literal('resampled'),
      source_grid: z.int().positive(),
      artifact_grid: z.int().positive(),
    }),
  ])
  .readonly()
export type ExactEligibility = z.infer<typeof exactEligibilitySchema>

export const pipelineSchema = statsSchema
  .extend({ model: modelSchema })
  .readonly()
export type PipelineFidelity = z.infer<typeof pipelineSchema>
