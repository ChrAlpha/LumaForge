import type {
  CubeFormat,
  ExportColorGraphStep,
  LookContract,
  RawRenderExposureSource,
} from '@lumaforge/luma-color-runtime'

// ---------------------------------------------------------------------------
// Identity sub-types
// ---------------------------------------------------------------------------

export interface SourceRawIdentity {
  /** Full-file streaming SHA-256 of the source bytes (see `source-content-id.ts`). */
  readonly sha256: string
  readonly byte_size: number
  /** Basename only, no directory. */
  readonly filename: string
  readonly decoded_dimensions: {
    readonly width: number
    readonly height: number
  }
}

export type LookSource =
  | {
      readonly kind: 'catalog'
      /** Entry document that declared this asset. */
      readonly entry_url: string
      /** Catalog through which it was selected, or null for a standalone entry. */
      readonly catalog_url: string | null
      readonly entry_id: string
      readonly entry_version: string
      readonly asset_sha256: string
      readonly license: string
    }
  | {
      readonly kind: 'file'
      readonly format: CubeFormat | 'adobe-xmp' | 'recipe'
      /** Basename only. */
      readonly filename: string
      readonly sha256: string
    }

export interface LookManifestIdentity {
  readonly look_sha256: string
  readonly source: LookSource
}

/**
 * Camera-calibration identity (DCP).
 *
 * Captures the inputs to DCP interpolation (sidecar params + white neutral)
 * so the resulting xyzToCamera matrix is reproducible without storing the
 * matrix bytes themselves.
 *
 * `dcp_params_sha256` IS the runtime content identity. No separate DCP
 * binary is applied at runtime; the sidecar (matrices m1/m2, illuminants,
 * schema_version, toneCurve) is the only thing that enters the solver, and
 * xyzToCamera is deterministic given (dcp_params, white_neutral) and the
 * recorded `environment.luma_color_runtime` semver.
 *
 * The sha256 is over the raw sidecar bytes as delivered by the catalog. The
 * fetcher surfaces the sha256 to the orchestrator; the orchestrator threads
 * it through to the identity. The engine writes the value RETURNED by the
 * orchestrator — never one separately assembled by the caller.
 *
 * Today only catalog-sourced calibration is modeled. The discriminant
 * leaves the door open for user-uploaded DCPs as a future kind.
 */
export interface CalibrationIdentity {
  readonly kind: 'catalog'
  readonly catalog_id: string
  readonly profile_id: string
  readonly schema_version: string
  readonly dcp_params_sha256: string
  readonly white_neutral: readonly [number, number, number]
  /** DCP interpolation parameter; 0 for single-illuminant profiles. */
  readonly alpha: number
  /** `false` ↔ `camera_profile.interpolation_capped` was emitted. */
  readonly converged: boolean
}

export const COLOR_GRAPH_DESCRIPTOR_VERSION = 4 as const

export interface DescriptorTableStep {
  readonly kind: 'lut3d'
  readonly size: number
  readonly domain_min: readonly [number, number, number]
  readonly domain_max: readonly [number, number, number]
  readonly data_length: number
  readonly data_encoding: 'float32-le'
  readonly data_sha256: string
}

/** A recipe's control points as the descriptor and identity record write them. */
export interface RecipeRbfDescriptorParams {
  readonly control_points: readonly {
    readonly source: readonly [number, number, number]
    readonly target: readonly [number, number, number]
  }[]
}

/** A parametric look's step: its declared operator, not its baked table. */
export interface DescriptorRecipeStep {
  readonly kind: 'lut3d'
  readonly operator: 'recipe-rbf'
  readonly operator_version: 1
  readonly size: number
  readonly params: RecipeRbfDescriptorParams
}

export type DescriptorLookStep = DescriptorTableStep | DescriptorRecipeStep

export type ColorGraphDescriptor = {
  descriptor_version: typeof COLOR_GRAPH_DESCRIPTOR_VERSION
  output_gamut: string
  output_transfer: string
  lut_profile: LookContract | null
  steps: Array<
    | DescriptorLookStep
    | ({ kind: Exclude<ExportColorGraphStep['kind'], 'lut3d'> } & Record<
        string,
        unknown
      >)
  >
}

export interface ColorGraphIdentity {
  /** SHA-256 of the canonical descriptor. */
  readonly fingerprint: string
  /**
   * Declared inputs, operators and literal constants of the resolved graph.
   * Its `descriptor_version` identifies the shape covered by `fingerprint`.
   */
  readonly descriptor: ColorGraphDescriptor
}

export interface OutputIdentity {
  readonly format: 'jpeg'
  readonly dimensions: { readonly width: number; readonly height: number }
  /** The primary (SDR) image's color space, gain map or not. */
  readonly color_space: 'srgb'
  readonly quality: number
  readonly filename: string
  readonly sha256: string
  /** Present only on an export that carries an HDR gain map. */
  readonly hdr_gain_map?: OutputHdrGainMapIdentity
}

/**
 * The HDR rendition an ISO 21496-1 gain map adds to the SDR JPEG: its
 * primaries, the luminance linear 1.0 and the nominal peak stand for, and the
 * gain map's JPEG quality (integer percent). Readers accept only the values
 * the current writers record.
 */
export interface OutputHdrGainMapIdentity {
  readonly format: 'iso-21496-1'
  readonly gamut: 'rec2020'
  readonly reference_white_nits: number
  readonly nominal_peak_nits: number
  readonly quality: number
}

// ---------------------------------------------------------------------------
// Params / policy / environment
// ---------------------------------------------------------------------------

export interface ToneCurveParams {
  readonly highlights: number
  readonly shadows: number
  readonly whites: number
  readonly blacks: number
  readonly contrast: number
}

export interface ColorBalanceParams {
  /** LumaForge user temperature slider (-100..100). */
  readonly temperature: number
  readonly tint: number
}

export interface SaturationParams {
  readonly saturation: number
  readonly vibrance: number
}

export interface SelectiveColorBandShift {
  readonly hue: number
  readonly saturation: number
  readonly lightness: number
}

/**
 * Geometry applied at full resolution before the color graph.
 *
 * The matrix is in source-normalized to output-normalized space, so it is
 * resolution independent: a reader can reproduce the same framing from the
 * source at any size. `output` records the frame it actually produced.
 */
export interface GeometryParams {
  readonly matrix: readonly number[]
  readonly constrain_crop: boolean
  readonly output: { readonly width: number; readonly height: number }
}

export interface RenderParams {
  readonly exposure_ev: number
  readonly tone_curve: ToneCurveParams
  readonly color_balance: ColorBalanceParams
  readonly saturation: SaturationParams
  /**
   * Per-band HSL shifts, all eight bands (red, orange, yellow, green, aqua,
   * blue, purple, magenta); omitted when every band is neutral.
   */
  readonly selective_color?: Readonly<Record<string, SelectiveColorBandShift>>
  /** Look strength the color graph used, continuous in 0..1. */
  readonly intensity: number
  /** Resolved raw-render exposure (EV) applied before user params. */
  readonly raw_render_exposure_ev: number
  readonly raw_render_exposure_source: RawRenderExposureSource
  /** Present only when a geometry was applied. */
  readonly geometry?: GeometryParams
}

export type RenderPolicyKind =
  'preview-quick' | 'preview-bounded-hq' | 'candidate' | 'export-full'

export interface PolicyChoice {
  readonly kind: RenderPolicyKind
  readonly row_slice: number
  readonly concurrency: number
  /** Decode budget (pixels) used for preview/candidate renders; absent for exports. */
  readonly max_pixels?: number
}

export interface NativeArtifactEnvironment {
  readonly build_id: string
  readonly variant: 'desktop' | 'low-memory'
}

export interface RenderEnvironment {
  readonly render_engine: string
  readonly luma_color_runtime: string
  readonly luma_raw_runtime: string
  readonly luma_jpeg_runtime: string
  readonly native_artifacts: NativeArtifactEnvironment
}

// ---------------------------------------------------------------------------
// Identity composition
// ---------------------------------------------------------------------------

/**
 * Identity block — what is known when a render STARTS: the source, look,
 * color graph, params, policy, and environment. `RenderManifest` extends it
 * with what exists only once the output bytes do.
 */
export interface RenderIdentity {
  readonly source_raw: SourceRawIdentity
  readonly calibration: CalibrationIdentity | null
  readonly look: LookManifestIdentity | null
  readonly color_graph: ColorGraphIdentity
  readonly render_params: RenderParams
  readonly policy: PolicyChoice
  readonly environment: RenderEnvironment
}

export type RenderManifestKind = 'preview' | 'candidate' | 'export'

/**
 * Final, post-render manifest — written ONCE after the output bytes exist and
 * their sha256 is known. See `./canonicalize.ts` for the canonicalization +
 * self-hash contract.
 */
export interface RenderManifest extends RenderIdentity {
  readonly manifest_version: 2
  readonly kind: RenderManifestKind
  /** ISO 8601 UTC; render completion timestamp. */
  readonly produced_at: string
  /** For agent-loop chaining. `null` when this is the root of a chain. */
  readonly parent_manifest_sha256: string | null
  readonly output: OutputIdentity
  /** Canonical SHA-256 of this manifest with `manifest_sha256` excluded. */
  readonly manifest_sha256: string
}
