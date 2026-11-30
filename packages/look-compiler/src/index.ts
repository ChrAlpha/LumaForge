export {
  compileLook,
  type CompileResult,
  type CompileTarget,
  modelForLook,
  resolveTargetOptions,
  type TargetAcceptance,
  type TargetDelivery,
  type TargetModelDeclaration,
  type TargetOptionDeclaration,
  TargetOptionError,
  type TargetOptions,
} from './compile'
export type {
  ExactEligibility,
  FidelityStat,
  FidelityStats,
  TargetModelRef,
} from './fidelity-layer'
export {
  type ContractCandidate,
  type IngestOutcome,
  type IngestRefusal,
  type IngestRefusalCode,
  inspectLookSource,
  isLookRecordText,
  LOOK_SOURCE_PREFIX_BYTES,
  type LookFileFormat,
  lookFileFormat,
  type LookSourceBytes,
  type LookSourceInspection,
  maxLookSourceBytes,
  type ParsedLookSource,
  parseLookSource,
  type ResolvedLook,
  resolveLookSource,
  type SuppliedContract,
} from './ingest'
export { renderLookReference } from './reference'
export {
  type LookFidelityInput,
  measureLookFidelity,
  parseLookFidelityReport,
} from './report'
export type { CompileTargetId, LookFidelityReport } from './report-schema'
export { reportSchema as lookFidelityReportSchema } from './report-schema'
export {
  checkFidelityReproduction,
  type FidelityReproduction,
} from './reproduction'
export { adobeTableFingerprint } from './targets/adobe-md5'
export {
  type AdobeRgbTable,
  AdobeRgbTableError,
  decodeAdobeRgbTable,
  encodeAdobeRgbTable,
} from './targets/adobe-rgbtable'
export {
  adobeRgbTableXmp,
  cameraRawFilename,
} from './targets/adobe-rgbtable-xmp'
export { writeAdobeXmp } from './targets/adobe-xmp'
export { readAdobeXmpLut } from './targets/adobe-xmp-ingest'
export {
  adobeXmpPrefixBytes,
  hasAdobeXmpPrefix,
  maxAdobeXmpBytes,
} from './targets/adobe-xmp-packet'
export { readAdobeXmp } from './targets/adobe-xmp-reader'
export { canonicalLumixCardFilename } from './targets/lumix-codec'
export { panasonicLumixCube } from './targets/panasonic-lumix'
export {
  type AnyCompileTarget,
  artifactTarget,
  COMPILE_TARGETS,
  compileTargetById,
  type RegisteredCompileTarget,
} from './targets/registry'
export {
  copyLookTestSet,
  type LookTestSet,
  TEST_SET_CLASSES,
  type TestSetClass,
} from './test-set'
export type { FidelityVerdict } from './verdict'
export { fidelityVerdict, formatFidelityVerdict } from './verdict'
export {
  ArtifactRecognitionError,
  prepareArtifactVerification,
  verifyArtifact,
} from './verify'
