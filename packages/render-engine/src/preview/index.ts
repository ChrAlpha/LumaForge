// `@lumaforge/render-engine/preview` subpath entry.
//
// CPU preview path: preview-render.ts, preview-plan.ts, and the
// worker-bridge module (CPU preview Worker abstraction), plus the
// candidate-render and contact-sheet primitives built on top of them.
// preview-color-plan.ts resolves the shared graph for the selected look.
// reference-frame.ts stores the decoded frame reference renders draw.

export {
  type PreviewColorPlan,
  resolvePreviewColorPlan,
  type ResolvePreviewColorPlanInput,
} from './preview-color-plan'
export {
  BOUNDED_HQ_PREVIEW_LOW_MEMORY_MAX_PIXELS,
  BOUNDED_HQ_PREVIEW_MAX_PIXELS,
  type BoundedHqPreviewTarget,
  createProgressivePreviewPlan,
  type ProgressivePreviewPlan,
  QUICK_PREVIEW_MAX_PIXELS,
  type QuickPreviewTarget,
} from './preview-plan'
export {
  renderCpuPreviewFrame,
  type RenderCpuPreviewFrameInput,
} from './preview-render'
export {
  decodeReferenceFrame,
  type DecodeReferenceFrameResult,
  encodeReferenceFrame,
  type EncodeReferenceFrameInput,
  REFERENCE_FRAME_SCHEMA,
  type ReferenceFrame,
  type ReferenceFrameHeader,
  type ReferenceFrameRefusal,
  referenceFrameSha256,
  type ReferenceFrameSource,
} from './reference-frame'
export {
  CpuPreviewClient,
  type CpuPreviewFrame,
  type CpuPreviewWorkerLike,
} from './worker-bridge/bridge'
export type {
  CpuPreviewFailureReason,
  CpuPreviewRequest,
  CpuPreviewResponse,
  CpuPreviewVariant,
} from './worker-bridge/protocol'

// Contact sheet
export {
  composeContactSheet,
  type ComposeContactSheetInput,
  type ContactSheet,
  type ContactSheetTile,
} from './contact-sheet'
export {
  encodePreviewFrameToJpeg,
  type EncodePreviewFrameToJpegInput,
  type PreviewJpegEncoder,
  type PreviewJpegEncoderFactory,
} from './preview-jpeg-encode'
