import type { TargetDelivery } from '@lumaforge/look-compiler'
import {
  COMPILE_TARGETS,
  lookFidelityReportSchema,
} from '@lumaforge/look-compiler'
import { DISPLAY_BASE_RENDERING } from '@lumaforge/luma-color-runtime'
import { z } from 'zod'

import { CLEANUP_STEPS, MAX_CLEANUP_FAILURES } from '../protocol/errors'
import { isPortablePathSegment } from '../workspace/paths'
import { LutContractInputSchema, RenderParamsSchema } from './params'
import { MAX_CANDIDATES_PER_SWEEP } from './plan'

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const dims = z.object({ width: z.int().positive(), height: z.int().positive() })
const nullableString = z.string().nullable()
const nullableNumber = z.number().nullable()

export const NativeArtifactsSchema = z.object({
  build_id: z.string(),
  variant: z.enum(['desktop', 'low-memory']),
})

export const RuntimeVersionsSchema = z.object({
  luma_raw_runtime: z.string(),
  luma_color_runtime: z.string(),
  luma_jpeg_runtime: z.string(),
  render_engine: z.string(),
  native_artifacts: NativeArtifactsSchema,
})

export const VersionResultSchema = z.object({
  lmfg: z.string(),
  node: z.string(),
  platform: z.string(),
  arch: z.string(),
  runtime_versions: RuntimeVersionsSchema,
})

const fidelityFields = lookFidelityReportSchema.unwrap().shape
const targetModel = z.object({
  id: z.string(),
  version: z.int().positive(),
  validation: z.enum(['spec', 'measured', 'unverified']),
})
const targetDelivery = z.object({
  kind: z.enum(
    COMPILE_TARGETS.map(({ delivery }) => delivery.kind) as [
      TargetDelivery['kind'],
      ...TargetDelivery['kind'][],
    ],
  ),
  constraints: z.array(z.string()).readonly(),
})
export const CapabilitiesResultSchema = z.object({
  compile_targets: z.array(
    z.object({
      id: z.string(),
      version: z.int().positive(),
      media_type: z.string(),
      delivery: targetDelivery,
      options: z.array(
        z.object({
          name: z.string(),
          values: z.array(z.number()).readonly(),
          default: z.number(),
          description: z.string(),
        }),
      ),
      models: z.array(
        targetModel.extend({
          roles: z.array(z.string()).readonly(),
          input_classes: z.array(z.string()).readonly(),
        }),
      ),
    }),
  ),
  render_tiers: z.object({
    cpu_wasm: z.object({
      available: z.boolean(),
      memory_profile: z.enum(['desktop', 'low-memory']),
      supports: z.array(z.string()),
      artifacts: z.object({ raw_wasm: z.boolean(), jpeg_wasm: z.boolean() }),
      reason: z.string().optional(),
    }),
    browser_bridge: z.object({
      available: z.boolean(),
      supports: z.array(z.string()),
      reason: z.string().optional(),
    }),
  }),
  active_tier: z.enum(['cpu_wasm']),
  fallback_order: z.array(z.string()),
  runtime_versions: RuntimeVersionsSchema,
  limits: z.object({
    max_candidates_per_sweep: z.int(),
    quick_preview_max_pixels: z.int(),
    bounded_hq_max_pixels: z.int(),
  }),
})

export const SchemaListResultSchema = z.object({
  schemas: z.array(z.object({ id: z.string(), description: z.string() })),
})

export const SchemaShowResultSchema = z.object({
  id: z.string(),
  description: z.string(),
  json_schema: z.record(z.string(), z.unknown()),
})

export const SessionSourceSchema = z.object({
  path: z.string(),
  filename: z.string(),
  byte_size: z.int().nonnegative(),
  sha256,
})

export const SessionRecordSchema = z.object({
  schema: z.literal('lmfg.session.v1'),
  id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  workspace_root: z.string(),
  source: SessionSourceSchema,
  decoded_dimensions: dims.nullable(),
  counters: z.object({
    previews: z.int(),
    iterations: z.int(),
    exports: z.int(),
  }),
  status: z.enum(['initialized', 'inspected']),
})

const workspaceId = z.string().refine(isPortablePathSegment, {
  message: 'Expected a single portable path segment.',
})

/**
 * `iterations/<id>/plan.json`. Records from 0.1.0 carry params without
 * `selective_color`; the params schema defaults it to null, so they read as
 * current records.
 */
export const IterationRecordSchema = z.object({
  schema: z.literal('lmfg.iteration.v1'),
  id: workspaceId,
  session_id: workspaceId,
  created_at: z.string(),
  kind: z.enum(['candidate', 'sweep']),
  base: RenderParamsSchema,
  candidates: z
    .array(
      z.object({
        id: workspaceId,
        tag: z.string().nullable(),
        params: RenderParamsSchema,
      }),
    )
    .min(1)
    .max(MAX_CANDIDATES_PER_SWEEP),
  options: z.object({
    max_pixels: z.int().positive(),
    quality: z.int().min(1).max(100),
    contact_sheet: z
      .object({
        cols: z.int().positive(),
        tile_width: z.int().positive(),
        gap: z.int().nonnegative(),
      })
      .nullable(),
  }),
})

/** `iterations/<id>/<name>.map.json`, written beside each contact sheet. */
export const ContactSheetMapSchema = z.object({
  schema: z.literal('lmfg.contact-sheet-map.v1'),
  iteration_id: workspaceId,
  cols: z.int().positive(),
  rows: z.int().positive(),
  tile_width: z.int().positive(),
  tile_height: z.int().positive(),
  gap: z.int().nonnegative(),
  width: z.int().positive(),
  height: z.int().positive(),
  tiles: z
    .array(
      z.object({
        candidate_id: workspaceId,
        index: z.int().nonnegative(),
        x: z.int().nonnegative(),
        y: z.int().nonnegative(),
        width: z.int().positive(),
        height: z.int().positive(),
      }),
    )
    .min(1)
    .max(MAX_CANDIDATES_PER_SWEEP),
})

export const SessionStatusResultSchema = SessionRecordSchema.extend({
  session_dir: z.string(),
  source_present: z.boolean(),
  iterations: z.array(
    z.object({
      id: z.string(),
      created_at: z.string(),
      kind: z.enum(['candidate', 'sweep']),
      candidate_count: z.int(),
      contact_sheet: z.boolean(),
    }),
  ),
  previews: z.array(z.string()),
  exports: z.array(
    z.object({
      name: z.string(),
      output_uri: z.string(),
      manifest_uri: z.string(),
    }),
  ),
})

export const SessionListResultSchema = z.object({
  workspace_root: z.string(),
  sessions: z.array(SessionRecordSchema),
})

export const ExposureSchema = z.object({
  ev: z.number(),
  multiplier: z.number(),
  source: z.enum(['dng-baseline', 'image-statistics', 'identity', 'user']),
})

export const InspectResultSchema = z.object({
  session_id: nullableString,
  source: SessionSourceSchema,
  metadata: z.object({
    make: nullableString,
    model: nullableString,
    lens: nullableString,
    iso: nullableNumber,
    aperture: nullableNumber,
    focal_length: nullableNumber,
    shutter: nullableNumber,
    timestamp: nullableNumber,
    orientation: nullableNumber,
    width: nullableNumber,
    height: nullableNumber,
    raw_width: nullableNumber,
    raw_height: nullableNumber,
    baseline_exposure: nullableNumber,
    support_level: z.enum(['official', 'experimental', 'unsupported']),
  }),
  decoded_dimensions: dims,
  embedded_preview: z
    .object({
      width: z.int(),
      height: z.int(),
      mime_type: z.string(),
      byte_size: z.int(),
      uri: z.string().nullable(),
    })
    .nullable(),
  export_capability: z.object({
    supported: z.boolean(),
    strategy: nullableString,
    width: z.int(),
    height: z.int(),
    reasons: z.array(z.string()),
  }),
  raw_render_exposure: ExposureSchema,
  timings_ms: z.record(z.string(), z.number()),
})

export const LutProfileOutputSchema = z.object({
  profile_id: z.string(),
  label: z.string(),
  role: z.string(),
  input_gamut: z.string(),
  input_transfer: z.string(),
  input_range: z.string(),
  output_gamut: nullableString,
  output_transfer: nullableString,
  output_range: nullableString,
})

export const LutResolutionSchema = z.object({
  kind: z.enum(['confirmed', 'recommended', 'unknown', 'unsupported-output']),
  confidence: z.enum(['metadata', 'user', 'persisted-user']).optional(),
  profile: LutProfileOutputSchema.optional(),
  recommendations: z.array(LutProfileOutputSchema).optional(),
})

const tuple3 = z.tuple([z.number(), z.number(), z.number()])

const lookSignal = z.object({
  gamut: z.string(),
  transfer: z.string(),
  range: z.enum(['full', 'legal']),
})
const lookContract = z.object({
  role: z.string(),
  input: lookSignal,
  output: lookSignal,
})
const assumptions = z.array(z.literal('input-range-assumed-full')).readonly()

const lookFileFormats = z.enum(['cube', 'lumix-cube', 'adobe-xmp', 'recipe'])
const adobeBase = z.literal(DISPLAY_BASE_RENDERING).optional()
export const LookInspectResultSchema = z.object({
  format: lookFileFormats,
  contract_source: z.literal('format-rule').optional(),
  authored_for: z.literal('adobe-camera-raw').optional(),
  base_rendering: adobeBase,
  path: z.string(),
  filename: z.string(),
  sha256,
  byte_size: z.int(),
  title: z.string(),
  size: z.int(),
  domain_min: tuple3,
  domain_max: tuple3,
  comments: z.array(z.string()),
  valid: z.boolean(),
  validation_errors: z.array(z.string()),
  resolution: LutResolutionSchema,
  candidates: z.array(LutContractInputSchema),
  look_sha256: sha256.nullable(),
  contract: lookContract.nullable(),
  assumptions,
})

export const LookShowResultSchema = z.object({
  look_sha256: sha256,
  title: z.string(),
  record_path: z.string(),
  compiled: z
    .array(
      z.object({
        target: z.string(),
        filenames: z.array(z.string()),
        look_sha256: sha256,
        artifact_sha256: sha256,
        artifact_path: z.string(),
        report_path: z.string(),
        report_sha256: sha256,
        verdict: fidelityFields.verdict,
      }),
    )
    .optional(),
  operator: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('table3d'),
      size: z.int().positive(),
      domain_min: tuple3.readonly(),
      domain_max: tuple3.readonly(),
      data_length: z.int().positive(),
      data_sha256: sha256,
      data_encoding: z.literal('float32-le'),
    }),
    z.object({
      kind: z.literal('recipe-rbf'),
      operator_version: z.literal(1),
      size: z.int().positive(),
      params: z.object({
        control_points: z
          .array(
            z.object({ source: tuple3.readonly(), target: tuple3.readonly() }),
          )
          .readonly(),
      }),
    }),
  ]),
  contract: lookContract,
  assumptions,
  authored_for: z
    .enum(['panasonic-photo-style', 'adobe-camera-raw'])
    .optional(),
  base_rendering: adobeBase,
  contract_source: z.enum(['file-metadata', 'format-rule', 'catalog', 'user']),
  source: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('file'),
      format: lookFileFormats,
      filename: z.string(),
      sha256,
    }),
    z.object({
      kind: z.literal('catalog'),
      catalog_url: nullableString,
      entry_url: z.string(),
      entry_id: z.string(),
      entry_version: z.string(),
      asset_sha256: sha256,
      license: z.string(),
    }),
  ]),
  renditions: z.object({
    sdr: z.enum(['look-output', 'linear-clip-srgb', 'bt2390-eetf-maxrgb']),
    hdr: z.enum(['none', 'scene-light', 'display-light']),
  }),
})

export const LookIngestResultSchema = LookShowResultSchema.extend({
  source_status: z.enum([
    'stored',
    'same-source',
    'different-source',
    'repaired',
  ]),
  stored_source_sha256: sha256,
})
export const LookFetchResultSchema = LookIngestResultSchema.extend({
  path: z.string(),
  url: z.string(),
  sha256,
  byte_size: z.int(),
  cached: z.boolean(),
})
export const LookCompileResultSchema = z
  .object({
    look_sha256: sha256,
    target: fidelityFields.target,
    artifact: z.object({
      path: z.string(),
      uri: z.string(),
      filename: z.string(),
      sha256,
      byte_size: z.int(),
      media_type: z.string(),
    }),
    fidelity: z.object({
      verdict: fidelityFields.verdict,
      encoding: fidelityFields.encoding,
      pipeline: fidelityFields.pipeline,
      report_path: z.string(),
      report_sha256: sha256,
    }),
    labels: z.array(z.string()).readonly(),
    delivery: targetDelivery.extend({ path: nullableString }),
  })
  .refine(
    ({ target, artifact, delivery }) => {
      const owner = COMPILE_TARGETS.find(({ id }) => id === target.id)
      return (
        owner?.mediaType === artifact.media_type &&
        owner.delivery.kind === delivery.kind
      )
    },
    { message: "The media type and delivery kind are the target's own." },
  )
export const LookVerifyResultSchema = z.object({
  results: z.array(
    z.object({
      recorded_report_sha256: sha256.nullable(),
      report: lookFidelityReportSchema,
      comparison: z
        .object({
          status: z.enum(['match', 'borderline', 'mismatch']),
          mismatches: z.array(z.string()).readonly(),
          borderline: z.array(z.string()).readonly(),
        })
        .nullable(),
    }),
  ),
})

export const LookListResultSchema = z.object({
  looks: z.array(LookShowResultSchema),
})

export const RenderOutputSchema = z.object({
  uri: z.string(),
  path: z.string(),
  width: z.int(),
  height: z.int(),
  byte_size: z.int(),
  sha256,
  quality: z.int().min(1).max(100),
})

export const PreviewResultSchema = z.object({
  session_id: z.string(),
  preview_id: z.string(),
  output: RenderOutputSchema,
  manifest_uri: z.string(),
  manifest_sha256: sha256,
  decode: z.enum(['quick', 'bounded-hq']),
  raw_render_exposure: ExposureSchema,
  color_graph_fingerprint: sha256,
  timings_ms: z.record(z.string(), z.number()),
})

export const CandidateSummarySchema = z.object({
  id: z.string(),
  index: z.int(),
  tag: nullableString,
  preview_uri: z.string(),
  manifest_uri: z.string(),
  manifest_sha256: sha256,
  metrics_uri: z.string(),
  width: z.int(),
  height: z.int(),
  byte_size: z.int(),
  sha256,
})

export const ContactSheetSummarySchema = z.object({
  uri: z.string(),
  map_uri: z.string(),
  width: z.int(),
  height: z.int(),
  cols: z.int(),
  rows: z.int(),
  tile_width: z.int(),
  tile_height: z.int(),
})

export const ResourceUsageSchema = z.object({
  /** Peak resident set size of the CLI process in bytes. */
  max_rss_bytes: z.int(),
})

/**
 * A cleanup step that did not finish for an export attempt the engine
 * retried: the step, the error code it maps to, and the errno for filesystem
 * failures. A listed `remove_temp_file` means a `.tmp` file may remain.
 */
export const CleanupFailureSchema = z.object({
  step: z.enum(CLEANUP_STEPS),
  code: z.string(),
  errno: z.string().optional(),
})

const cleanupFailureFields = {
  cleanup_failures: z
    .array(CleanupFailureSchema)
    .max(MAX_CLEANUP_FAILURES)
    .optional(),
  cleanup_failures_omitted: z.int().positive().optional(),
}

export const IterationResultSchema = z.object({
  session_id: z.string(),
  iteration_id: z.string(),
  iteration_dir: z.string(),
  kind: z.enum(['candidate', 'sweep']),
  candidate_count: z.int(),
  candidates: z.array(CandidateSummarySchema),
  contact_sheet: ContactSheetSummarySchema.nullable(),
  decode: z.enum(['quick', 'bounded-hq']),
  raw_render_exposure: ExposureSchema,
  /** Worker pool size actually used (1 = inline). */
  concurrency: z.int(),
  timings_ms: z.record(z.string(), z.number()),
  resource: ResourceUsageSchema,
})

export const ExportResultSchema = z.object({
  session_id: z.string(),
  output: RenderOutputSchema,
  manifest_uri: z.string(),
  manifest_sha256: sha256,
  parent_manifest_sha256: sha256.nullable(),
  color_graph_fingerprint: sha256,
  raw_render_exposure: ExposureSchema,
  /** The JPEG carries an ISO 21496-1 gain map to the HDR rendition. */
  hdr_gain_map: z.boolean(),
  strips: z.int(),
  timings_ms: z.record(z.string(), z.number()),
  resource: ResourceUsageSchema.optional(),
  ...cleanupFailureFields,
})

export const ReplayResultSchema = z.object({
  session_id: nullableString,
  manifest_path: z.string(),
  kind: z.enum(['preview', 'candidate', 'export']),
  reproduced: z.boolean(),
  expected_sha256: sha256,
  actual_sha256: sha256,
  fingerprint_match: z.literal(true),
  look_source_reproduced: z.literal(true).nullable(),
  skipped_look_sources: z.array(
    z.object({
      location: z.enum(['cache', 'store']),
      path: z.string(),
      code: z.string(),
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  output: RenderOutputSchema,
  /** The replayed JPEG carries the gain map its manifest records. */
  hdr_gain_map: z.boolean(),
  manifest_uri: z.string(),
  manifest_sha256: sha256,
  parent_manifest_sha256: sha256,
  timings_ms: z.record(z.string(), z.number()),
  ...cleanupFailureFields,
})

export const CompareSheetResultSchema = z.object({
  session_id: z.string(),
  iteration_id: z.string(),
  contact_sheet: ContactSheetSummarySchema,
  tiles: z.array(
    z.object({
      candidate_id: z.string(),
      index: z.int(),
      x: z.int(),
      y: z.int(),
      width: z.int(),
      height: z.int(),
    }),
  ),
})

export const MetricsSchema = z.object({
  schema: z.literal('lmfg.metrics.v1'),
  width: z.int(),
  height: z.int(),
  sampled_pixels: z.int(),
  luma: z.object({
    mean: z.number(),
    p1: z.number(),
    p50: z.number(),
    p99: z.number(),
    clipped_highlight_ratio: z.number(),
    clipped_shadow_ratio: z.number(),
  }),
  chroma: z.object({ mean_saturation: z.number(), colorfulness: z.number() }),
  histogram: z.object({ bins: z.int(), luma: z.array(z.int()) }),
  approximate: z.boolean(),
})

export const MetricsResultSchema = z.object({
  session_id: z.string(),
  iteration_id: z.string(),
  candidate_id: z.string(),
  metrics_uri: z.string(),
  metrics: MetricsSchema,
})

export const METRIC_KEY_VALUES = [
  'luma.mean',
  'luma.p1',
  'luma.p50',
  'luma.p99',
  'luma.clipped_highlight_ratio',
  'luma.clipped_shadow_ratio',
  'chroma.mean_saturation',
  'chroma.colorfulness',
] as const

export const MetricKeySchema = z.enum(METRIC_KEY_VALUES)
export type MetricKey = z.output<typeof MetricKeySchema>

export const ObjectiveTermSchema = z
  .strictObject({
    target: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    weight: z.number().min(0).default(1),
  })
  .refine(
    (term) =>
      (term.target !== undefined) !==
      (term.min !== undefined || term.max !== undefined),
    { message: 'Use either a target or a min/max range.' },
  )
  .refine(
    (term) =>
      term.min === undefined || term.max === undefined || term.min <= term.max,
    { message: 'min must not exceed max.' },
  )
  .describe(
    'Aim for target, or stay within [min, max]; penalty = weight × distance.',
  )

export const ObjectiveSchema = z
  .partialRecord(MetricKeySchema, ObjectiveTermSchema)
  .refine((objective) => Object.keys(objective).length > 0, {
    message: 'An objective needs at least one metric term.',
  })
  .describe('Objective for `lmfg metrics rank`: one term per metric key.')

export const MetricDeltaSchema = z.object({
  baseline: z.number(),
  value: z.number(),
  delta: z.number(),
})

export const MetricsCompareResultSchema = z.object({
  session_id: z.string(),
  iteration_id: z.string(),
  baseline_candidate_id: z.string(),
  candidates: z.array(
    z.object({
      candidate_id: z.string(),
      tag: nullableString,
      metrics_uri: z.string(),
      deltas: z.record(MetricKeySchema, MetricDeltaSchema),
    }),
  ),
})

export const MetricsRankResultSchema = z.object({
  session_id: z.string(),
  iteration_id: z.string(),
  objective: ObjectiveSchema,
  ranking: z.array(
    z.object({
      rank: z.int(),
      candidate_id: z.string(),
      tag: nullableString,
      score: z.number(),
      terms: z.array(
        z.object({
          key: MetricKeySchema,
          value: z.number(),
          penalty: z.number(),
          weight: z.number(),
        }),
      ),
      preview_uri: z.string(),
      manifest_sha256: sha256,
    }),
  ),
})

/** Why a structurally valid manifest records an export the engine cannot produce. */
const ManifestGeometryRefusalSchema = z.discriminatedUnion('reason', [
  z.object({
    /** A preview or candidate records a geometry; only exports apply one. */
    reason: z.literal('non-export-geometry'),
    kind: z.enum(['preview', 'candidate']),
  }),
  z.object({
    /** The planner refuses the geometry on the recorded source frame. */
    reason: z.literal('unplannable-geometry'),
    source: dims,
    /** The planner's own refusal message. */
    cause: z.string(),
  }),
  z.object({
    /** The recorded geometry output is not the frame the planner plans. */
    reason: z.literal('geometry-output-mismatch'),
    source: dims,
    recorded: dims,
    planned: dims,
  }),
  z.object({
    /** The recorded output is not the frame the source or geometry delivers. */
    reason: z.literal('output-mismatch'),
    delivered_by: z.enum(['geometry', 'source']),
    recorded: dims,
    delivered: dims,
  }),
])

export const ManifestVerifyResultSchema = z.object({
  path: z.string(),
  /** `structural_valid`, and the geometry is not unexecutable. */
  valid: z.boolean(),
  /** The seal over the whole file and the full v2 structure. */
  structural_valid: z.boolean(),
  /**
   * Whether the recorded geometry and output dimensions describe an export
   * the engine can produce. Null when the manifest is not structurally valid
   * (nothing was checked) or is a preview or candidate that records no
   * geometry (nothing to check).
   */
  geometry_executable: z.boolean().nullable(),
  /** Set exactly when `geometry_executable` is false. */
  geometry_refusal: ManifestGeometryRefusalSchema.nullable(),
  manifest_sha256: sha256.nullable(),
  kind: nullableString,
  issues: z.array(z.string()),
  warnings: z.array(z.string()),
  environment_match: z.boolean().nullable(),
})

export const ManifestShowResultSchema = z.object({
  path: z.string(),
  verified: z.boolean(),
  warnings: z.array(z.string()),
  manifest: z.record(z.string(), z.unknown()),
})

export const DryRunResultSchema = z.object({
  dry_run: z.literal(true),
  command: z.string(),
  plan: z.record(z.string(), z.unknown()),
})

export const ErrorEnvelopeSchema = z.object({
  schema: z.literal('lmfg.error.v1'),
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
    suggested_next_actions: z.array(z.string()),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
})

export const EventSchema = z
  .object({
    event: z.string(),
    schema: z.literal('lmfg.event.v1'),
  })
  .catchall(z.unknown())

export type RuntimeVersions = z.output<typeof RuntimeVersionsSchema>
export type VersionResult = z.output<typeof VersionResultSchema>
export type CapabilitiesResult = z.output<typeof CapabilitiesResultSchema>
export type SessionRecord = z.output<typeof SessionRecordSchema>
export type IterationRecord = z.output<typeof IterationRecordSchema>
export type ContactSheetMap = z.output<typeof ContactSheetMapSchema>
export type SessionStatusResult = z.output<typeof SessionStatusResultSchema>
export type InspectResult = z.output<typeof InspectResultSchema>
export type LutProfileOutput = z.output<typeof LutProfileOutputSchema>
export type LutResolutionOutput = z.output<typeof LutResolutionSchema>
export type LookInspectResult = z.output<typeof LookInspectResultSchema>
export type LookShowResult = z.output<typeof LookShowResultSchema>
export type LookIngestResult = z.output<typeof LookIngestResultSchema>

export type PreviewResult = z.output<typeof PreviewResultSchema>
export type CandidateSummary = z.output<typeof CandidateSummarySchema>
export type IterationResult = z.output<typeof IterationResultSchema>
export type ExportResult = z.output<typeof ExportResultSchema>
export type CompareSheetResult = z.output<typeof CompareSheetResultSchema>
export type ReplayResult = z.output<typeof ReplayResultSchema>
export type Metrics = z.output<typeof MetricsSchema>
export type MetricsResult = z.output<typeof MetricsResultSchema>
export type ManifestVerifyResult = z.output<typeof ManifestVerifyResultSchema>
export type MetricsCompareResult = z.output<typeof MetricsCompareResultSchema>
export type MetricsRankResult = z.output<typeof MetricsRankResultSchema>
export type Objective = z.output<typeof ObjectiveSchema>
