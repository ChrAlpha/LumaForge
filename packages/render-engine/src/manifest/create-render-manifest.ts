// `createRenderManifest` — the single place that assembles and seals a
// `RenderManifest` v2 from render-time facts. Shared by the CLI and the
// browser app so both write identical, cross-verifiable manifests.

import type { SupportedExportColorGraphDescriptor } from '@lumaforge/luma-color-runtime'

import { sealRenderManifest } from './canonicalize'
import { colorGraphIdentity } from './color-graph-descriptor'
import { OUTPUT_HDR_GAIN_MAP } from './hdr-gain-map-identity'
import type { IdentifiedLook } from './look-identity'
import { fingerprintLook, lookIdentityFromDescriptor } from './look-identity'
import type {
  CalibrationIdentity,
  LookSource,
  PolicyChoice,
  RenderEnvironment,
  RenderManifest,
  RenderManifestKind,
  RenderParams,
  SourceRawIdentity,
} from './render-manifest'

export type CreateRenderManifestInput = {
  readonly kind: RenderManifestKind
  readonly source_raw: SourceRawIdentity
  readonly calibration?: CalibrationIdentity | null
  readonly lookSource: LookSource | null
  /** Reuse the declaration when this owner supplied the rendered table. */
  readonly identifiedLook?: IdentifiedLook
  readonly graph: SupportedExportColorGraphDescriptor
  readonly render_params: RenderParams
  readonly policy: PolicyChoice
  readonly environment: RenderEnvironment
  readonly output: {
    readonly width: number
    readonly height: number
    /** JPEG quality as an integer percentage (1–100). */
    readonly quality: number
    readonly filename: string
    readonly sha256: string
    /** The JPEG carries the HDR gain map an export with `hdrGainMap` writes. */
    readonly hdrGainMap?: boolean
  }
  readonly parent_manifest_sha256: string | null
  /** ISO 8601 UTC; defaults to now. */
  readonly produced_at?: string
}

export function createRenderManifest(
  input: CreateRenderManifestInput,
): RenderManifest {
  const colorGraph = colorGraphIdentity(input.graph, input.identifiedLook)
  const record = lookIdentityFromDescriptor(colorGraph.descriptor)
  if (record ? !input.lookSource : input.lookSource !== null) {
    throw new Error(
      'A look source is required exactly when the graph applies a look.',
    )
  }
  return sealRenderManifest({
    manifest_version: 2,
    kind: input.kind,
    produced_at: input.produced_at ?? new Date().toISOString(),
    parent_manifest_sha256: input.parent_manifest_sha256,
    source_raw: input.source_raw,
    calibration: input.calibration ?? null,
    look:
      record && input.lookSource
        ? {
            look_sha256:
              input.identifiedLook?.lookSha256 ?? fingerprintLook(record),
            source: input.lookSource,
          }
        : null,
    color_graph: colorGraph,
    render_params: input.render_params,
    policy: input.policy,
    environment: input.environment,
    output: {
      format: 'jpeg',
      dimensions: { width: input.output.width, height: input.output.height },
      color_space: 'srgb',
      quality: input.output.quality,
      filename: input.output.filename,
      sha256: input.output.sha256,
      ...(input.output.hdrGainMap ? { hdr_gain_map: OUTPUT_HDR_GAIN_MAP } : {}),
    },
  })
}
