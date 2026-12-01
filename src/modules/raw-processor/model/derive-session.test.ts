import { describe, expect, it } from 'vitest'

import { testActiveLook } from '../test-support/builders'
import {
  deriveCanEdit,
  deriveExportRefusal,
  deriveLookHdrExportRefusal,
  deriveLutContractExportRefusal,
  selectDisplaySource,
} from './derive-session'
import type { ImageSession, PreviewBundle } from './session'
import { createImageSession } from './session-factory'

function sessionWith(
  preview: Partial<PreviewBundle>,
  exportState: Partial<ImageSession['exportState']> = {},
): ImageSession {
  const session = createImageSession(new File(['raw'], 'frame.ARW'))
  return {
    ...session,
    previewBundle: { ...session.previewBundle, ...preview },
    exportState: { ...session.exportState, ...exportState },
  }
}

const SUPPORTED = {
  fullResCapability: { status: 'supported', width: 8000, height: 6000 },
} as const

describe('session derivation', () => {
  it('displays the best ready preview and edits once any one is ready', () => {
    const none = sessionWith({})
    expect(selectDisplaySource(none.previewBundle)).toBe('none')
    expect(deriveCanEdit(none)).toBe(false)

    const embedded = sessionWith({
      embeddedPreview: { status: 'ready', width: 160, height: 120 },
    })
    expect(selectDisplaySource(embedded.previewBundle)).toBe('embedded')
    expect(deriveCanEdit(embedded)).toBe(true)

    const quick = sessionWith({
      embeddedPreview: { status: 'ready', width: 160, height: 120 },
      quickDecodePreview: { status: 'ready', width: 2000, height: 1250 },
    })
    expect(selectDisplaySource(quick.previewBundle)).toBe('quick')

    const hq = sessionWith({
      quickDecodePreview: { status: 'ready', width: 2000, height: 1250 },
      boundedHqPreview: { status: 'ready', width: 4000, height: 3000 },
    })
    expect(selectDisplaySource(hq.previewBundle)).toBe('bounded-hq')
  })

  it('needs no bounded HQ preview and no fresh result to export', () => {
    const hqFailed = sessionWith(
      {
        quickDecodePreview: { status: 'ready', width: 2000, height: 1250 },
        boundedHqPreview: { status: 'failed' },
      },
      SUPPORTED,
    )
    expect(selectDisplaySource(hqFailed.previewBundle)).toBe('quick')
    expect(deriveExportRefusal(hqFailed, null)).toBeUndefined()
    expect(
      deriveExportRefusal(
        {
          ...hqFailed,
          exportState: { ...hqFailed.exportState, status: 'ready' },
        },
        null,
      ),
    ).toBeUndefined()
  })
})

describe('the active look and full-resolution export', () => {
  const vlog = {
    role: 'scene-creative',
    inputProfile: 'panasonic-vgamut-vlog',
    outputGamut: 'v-gamut',
    outputTransfer: 'v-log',
    outputRange: 'full',
  } as const

  it('refuses a look that waits for a contract, naming which side to choose', () => {
    expect(deriveLutContractExportRefusal(null)).toBeUndefined()
    expect(deriveLutContractExportRefusal(testActiveLook())).toBeUndefined()
    expect(
      deriveLutContractExportRefusal(testActiveLook({ contract: null })),
    ).toEqual({ code: 'lut-input-unconfirmed' })
    expect(
      deriveLutContractExportRefusal(
        testActiveLook({
          contract: null,
          declared: { kind: 'unsupported-output', recommendations: [] },
        }),
      ),
    ).toEqual({ code: 'lut-output-unsupported' })
  })

  it('refuses a contract the look rules refuse with their reason', () => {
    const refused = testActiveLook({
      refusal: {
        code: 'unsupported-output',
        message: 'A linear output is not supported.',
      },
    })
    expect(deriveLutContractExportRefusal(refused)).toEqual({
      code: 'lut-output-refused',
      detail: 'A linear output is not supported.',
    })
    const session = sessionWith(
      { quickDecodePreview: { status: 'ready', width: 8, height: 6 } },
      SUPPORTED,
    )
    expect(deriveExportRefusal(session, refused)).toEqual(
      deriveLutContractExportRefusal(refused),
    )
  })

  it('takes HDR eligibility from the resolved look alone', () => {
    expect(deriveLookHdrExportRefusal(null)).toBeUndefined()
    expect(deriveLookHdrExportRefusal(testActiveLook())).toEqual({
      code: 'hdr-look-unsupported',
    })
    expect(
      deriveLookHdrExportRefusal(testActiveLook({ contract: vlog })),
    ).toBeUndefined()
    expect(
      deriveLookHdrExportRefusal(testActiveLook({ contract: null })),
    ).toEqual({ code: 'look-unsupported' })
  })
})
