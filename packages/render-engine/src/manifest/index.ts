// `@lumaforge/render-engine/manifest` subpath entry.

export {
  canonicalizeJson,
  computeManifestSha256,
  sealRenderManifest,
  verifyManifestSha256,
} from './canonicalize'
export {
  type CapturedRenderGraph,
  captureRenderGraph,
  colorGraphIdentity,
  describeColorGraph,
  fingerprintColorGraph,
} from './color-graph-descriptor'
export {
  createRenderManifest,
  type CreateRenderManifestInput,
} from './create-render-manifest'
export {
  checkRecordedExportGeometry,
  type RecordedDimensions,
  type RecordedExportFrame,
  type RecordedGeometryCheck,
  type RecordedGeometryRefusal,
} from './export-geometry'
export { OUTPUT_HDR_GAIN_MAP } from './hdr-gain-map-identity'
export {
  describeLutProfile,
  fingerprintLook,
  IdentifiedLook,
  lookIdentity,
  lookIdentityFromDescriptor,
  type LookIdentityRecord,
  lookSha256FromDescriptor,
} from './look-identity'
export { type LookRecord, parseLookRecord } from './look-record'
export {
  checkLookSource,
  fileLookSource,
  lookSourceSha256,
} from './look-source'
export {
  parseRenderManifest,
  type ParseRenderManifestResult,
  type RenderManifestIssue,
} from './parse-render-manifest'
export type {
  CalibrationIdentity,
  ColorBalanceParams,
  ColorGraphDescriptor,
  ColorGraphIdentity,
  GeometryParams,
  LookManifestIdentity,
  LookSource,
  NativeArtifactEnvironment,
  OutputHdrGainMapIdentity,
  OutputIdentity,
  PolicyChoice,
  RenderEnvironment,
  RenderIdentity,
  RenderManifest,
  RenderManifestKind,
  RenderParams,
  RenderPolicyKind,
  SaturationParams,
  SelectiveColorBandShift,
  SourceRawIdentity,
  ToneCurveParams,
} from './render-manifest'
export { COLOR_GRAPH_DESCRIPTOR_VERSION } from './render-manifest'
export {
  type ManifestRenderParamsInput,
  projectManifestRenderParams,
  type RecordedRawRenderExposure,
} from './render-params'
export {
  sourceContentIdFromBytes,
  type SourceContentIdResult,
} from './source-content-id'
export {
  createStreamingSha256,
  sha256Hex,
  type StreamingSha256,
} from './streaming-sha256'
