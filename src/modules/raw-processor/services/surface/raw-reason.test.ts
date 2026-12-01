import type { LookIssue, LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import type { Translate } from '~/lib/i18n'
import enMessages from '~/locales/en.json'
import zhMessages from '~/locales/zh-CN.json'
import { testActiveLook } from '~/modules/raw-processor/test-support/builders'

import { FULL_RES_EXPORT_REASON_CODES } from '../../model/export-result'
import type { PreviewLookReason } from './raw-reason'
import {
  FULL_RES_EXPORT_REASON_COPY,
  fullResExportReasonText,
  PREVIEW_LOOK_REASON_COPY,
  previewLookReasonMessageKey,
  resolvePreviewLookReason,
  supportLevelMessageKey,
} from './raw-reason'

function profile(overrides: Partial<LUTColorProfile> = {}): LUTColorProfile {
  return {
    id: 'test-profile',
    label: 'Test profile',
    role: 'scene-creative',
    inputGamut: 'v-gamut',
    inputTransfer: 'v-log',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: 'full',
    aliases: [],
    ...overrides,
  }
}

describe('resolvePreviewLookReason', () => {
  it('reports an unconfirmed contract and nothing once it resolves', () => {
    expect(resolvePreviewLookReason(null)).toBeNull()
    expect(
      resolvePreviewLookReason(
        testActiveLook({
          contract: null,
          declared: { kind: 'recommended', recommendations: [profile()] },
        }),
      ),
    ).toBe('lut-input-unconfirmed')
    expect(
      resolvePreviewLookReason(
        testActiveLook({
          contract: null,
          declared: { kind: 'unsupported-output', recommendations: [] },
        }),
      ),
    ).toBe('lut-output-unsupported')
    expect(resolvePreviewLookReason(testActiveLook())).toBeNull()
  })

  it('names the output side the look rules refuse, and the input side otherwise', () => {
    const refusedWith = (code: LookIssue['code']) =>
      testActiveLook({
        refusal: {
          code: 'contract-incomplete',
          message: code,
          issues: [{ code, message: code }],
        },
      })
    expect(
      resolvePreviewLookReason(refusedWith('output-profile-missing')),
    ).toBe('lut-output-profile-missing')
    expect(resolvePreviewLookReason(refusedWith('output-range-unknown'))).toBe(
      'lut-output-range-unknown',
    )
    expect(
      resolvePreviewLookReason(refusedWith('output-transfer-linear')),
    ).toBe('lut-output-transfer-linear')
    expect(resolvePreviewLookReason(refusedWith('unsupported-contract'))).toBe(
      'lut-contract-refused',
    )
  })
})

describe('preview look reason copy', () => {
  const reasons = Object.keys(PREVIEW_LOOK_REASON_COPY) as PreviewLookReason[]

  it('names every reason a processed preview can report, in both locales', () => {
    expect(Object.keys(PREVIEW_LOOK_REASON_COPY).sort()).toEqual(
      [...reasons].sort(),
    )
    for (const reason of reasons) {
      const key = previewLookReasonMessageKey(reason)
      expect(enMessages[key]).toBeTruthy()
      expect(zhMessages[key]).toBeTruthy()
      expect(enMessages[key]).not.toMatch(/—/)
      expect(zhMessages[key]).not.toMatch(/—/)
    }
    expect(new Set(reasons.map(previewLookReasonMessageKey)).size).toBe(
      reasons.length,
    )
  })

  it('says the look is not drawn instead of calling it applied', () => {
    for (const reason of reasons) {
      const key = previewLookReasonMessageKey(reason)
      expect(enMessages[key]).toMatch(/^Not in preview · /)
      expect(zhMessages[key]).toMatch(/预览未套用 · /)
    }
  })
})

describe('supportLevelMessageKey', () => {
  it('keeps an unsupported file unsupported', () => {
    expect(supportLevelMessageKey('unsupported')).toBe(
      'raw.support.unsupported',
    )
    expect(supportLevelMessageKey('experimental')).toBe(
      'raw.support.experimental',
    )
  })
})

describe('full-resolution export reason copy', () => {
  const zhT: Translate = (key) => zhMessages[key]

  it('gives each refusal without diagnostic text its own translated copy', () => {
    const copied = FULL_RES_EXPORT_REASON_CODES.filter(
      (code) => code !== 'runtime-unsupported' && code !== 'lut-output-refused',
    )
    for (const code of copied) {
      const key = FULL_RES_EXPORT_REASON_COPY[code]
      expect(zhMessages[key]).not.toBe(enMessages[key])
      expect(fullResExportReasonText({ code }, zhT)).toBe(zhMessages[key])
    }
    expect(new Set(Object.values(FULL_RES_EXPORT_REASON_COPY)).size).toBe(
      copied.length,
    )
  })

  it('shows diagnostic text as data in every locale', () => {
    for (const code of ['runtime-unsupported', 'lut-output-refused'] as const) {
      const reason = { code, detail: 'processed-window-unavailable' }
      expect(fullResExportReasonText(reason, zhT)).toBe(
        'processed-window-unavailable',
      )
    }
  })
})
