import { onTestFinished, vi } from 'vitest'

import { DEFAULT_PREVIEW_VIEW } from '~/lib/preview/preview-view'

import { setHdrExport } from '../state/export-options.atoms'
import {
  setHdrPreviewChoice,
  setPreviewExtendedRange,
} from '../state/hdr-preview.atoms'
import { setDetachedPreviewView } from '../state/preview-view.atoms'
import {
  DEFAULT_COLOR_INTENT,
  setActiveLook,
  setErrorMessage,
  setPipelineStats,
  setProcessingParams,
  setProcessingStatus,
  setProgress,
} from '../state/workflow.atoms'

/** Puts every workflow atom of the shared store back to its initial value. */
export function resetToDefaults(): void {
  setProcessingStatus('idle')
  setErrorMessage(null)
  setProgress(0)
  setPipelineStats(null)
  setActiveLook(null)
  setProcessingParams({ ...DEFAULT_COLOR_INTENT })
  setDetachedPreviewView(DEFAULT_PREVIEW_VIEW)
  setHdrExport(false)
  setHdrPreviewChoice(null)
  setPreviewExtendedRange(false)
}

/** The preview canvas keeps its extended range and the display advertises HDR. */
export function enableExtendedHdrSurface(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(dynamic-range: high)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))
  setPreviewExtendedRange(true)
  onTestFinished(() => {
    setPreviewExtendedRange(false)
    vi.unstubAllGlobals()
  })
}
