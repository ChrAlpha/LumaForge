import type { HdrGainMapSupport } from '@lumaforge/luma-color-runtime'
import { resolveLutHdrGainMapSupport } from '@lumaforge/luma-color-runtime'

import type { ActiveLook } from './active-look'
import type { FullResExportReason } from './export-result'
import type { ImageSession, PreviewBundle } from './session'

export function selectDisplaySource(
  preview: PreviewBundle,
): 'embedded' | 'quick' | 'bounded-hq' | 'none' {
  if (preview.boundedHqPreview.status === 'ready') return 'bounded-hq'
  if (preview.quickDecodePreview.status === 'ready') return 'quick'
  if (preview.embeddedPreview.status === 'ready') return 'embedded'
  return 'none'
}

export function deriveCanEdit(session: ImageSession): boolean {
  return selectDisplaySource(session.previewBundle) !== 'none'
}

/**
 * Why the active look's colour contract keeps full-resolution export from
 * reproducing it (an input to choose, an output to choose, or an output this
 * build cannot deliver); undefined when the contract is exportable. Choosing
 * a different contract is the fix for every one of these. A contract the
 * look rules refuse keeps their reason as its detail.
 */
export function deriveLutContractExportRefusal(
  activeLook: ActiveLook | null,
): FullResExportReason | undefined {
  switch (activeLook?.state.kind) {
    case undefined:
    case 'look': {
      return undefined
    }
    case 'refused': {
      return {
        code: 'lut-output-refused',
        detail: activeLook.state.refusal.message,
      }
    }
    case 'unconfirmed': {
      return activeLook.declared.kind === 'unsupported-output'
        ? { code: 'lut-output-unsupported' }
        : { code: 'lut-input-unconfirmed' }
    }
  }
}

/** The workflow refusal for the color runtime's HDR decision. */
export function hdrExportRefusal(
  support: HdrGainMapSupport,
): FullResExportReason | undefined {
  if (support.supported) return undefined
  switch (support.reason) {
    case 'lut-log-output-role':
      return { code: 'hdr-log-output-role' }
    case 'lut-display-output':
      return { code: 'hdr-look-unsupported' }
    case 'unsupported-pipeline':
      return { code: 'look-unsupported' }
  }
}

export function deriveLookHdrExportRefusal(
  activeLook: ActiveLook | null,
): FullResExportReason | undefined {
  if (!activeLook) return undefined
  if (activeLook.state.kind !== 'look') return { code: 'look-unsupported' }
  return hdrExportRefusal(
    resolveLutHdrGainMapSupport(activeLook.state.look.contract),
  )
}

/**
 * Why the session keeps a full-resolution export from starting. The runtime's
 * verdict decides an unsupported source; its reasons are only the detail.
 */
export function deriveExportRefusal(
  session: ImageSession,
  activeLook: ActiveLook | null,
): FullResExportReason | undefined {
  if (session.exportState.status === 'exporting') {
    return { code: 'export-running' }
  }

  if (session.previewBundle.quickDecodePreview.status !== 'ready') {
    return { code: 'quick-preview-pending' }
  }

  const capability = session.exportState.fullResCapability
  switch (capability.status) {
    case 'unknown':
      return { code: 'capability-unchecked' }
    case 'probing':
      return { code: 'capability-probing' }
    case 'unsupported':
      return { code: 'runtime-unsupported', detail: capability.reason }
    case 'supported':
      return deriveLutContractExportRefusal(activeLook)
  }
}
