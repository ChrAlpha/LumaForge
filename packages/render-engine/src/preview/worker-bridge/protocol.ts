import type {
  HdrPreviewView,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'

import type { ReferenceFrameHeader } from '../reference-frame'

export type CpuPreviewVariant = 'processed' | 'neutral'

export type CpuPreviewFailureReason =
  | 'worker-construction-failed'
  | 'worker-module-load-failed'
  | 'source-transfer-failed'
  | 'invalid-source-buffer'
  /** The reference frame's bytes do not decode as one. */
  | 'reference-frame-refused'
  | 'render-failed'
  | 'out-of-memory'

export type CpuPreviewRequest =
  | {
      type: 'loadSource'
      sourceId: string
      width: number
      height: number
      data: Uint16Array
    }
  | {
      type: 'render'
      sourceId: string
      requestId: number
      graph: SupportedExportColorGraphDescriptor
      variant: CpuPreviewVariant
      /** An HDR preview view of the processed frame; omitted, the SDR picture. */
      hdrView?: HdrPreviewView
    }
  | { type: 'disposeSource'; sourceId: string }
  /**
   * The encoded reference frame, decoded here and loaded as the source, so
   * the page's thread never inflates, predicts or hashes its samples.
   */
  | { type: 'loadReferenceFrame'; sourceId: string; bytes: Uint8Array }

export type CpuPreviewResponse =
  | {
      type: 'rendered'
      sourceId: string
      requestId: number
      rgba: Uint8ClampedArray
      width: number
      height: number
    }
  | {
      /** The reference frame decoded and loaded as the source. */
      type: 'referenceFrameLoaded'
      sourceId: string
      header: ReferenceFrameHeader
    }
  | {
      type: 'error'
      sourceId: string
      requestId?: number
      reason: CpuPreviewFailureReason
    }
