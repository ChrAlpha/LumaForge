import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { DEFAULT_LOOK_INTENSITY } from './look-strength'
import {
  computeColorParams,
  computeIntensityChange,
  computeToneParams,
} from './orchestrate-params-update'

const NEUTRAL_INTENT: ColorGraphIntent = Object.freeze({
  ...NEUTRAL_USER_COLOR_INTENT,

  intensity: DEFAULT_LOOK_INTENSITY,
})

function createIntent(
  overrides: Partial<ColorGraphIntent> = {},
): ColorGraphIntent {
  return { ...NEUTRAL_INTENT, ...overrides }
}

function expectNoViewFields(value: object) {
  expect(value).not.toHaveProperty('viewMode')
  expect(value).not.toHaveProperty('compareSplit')
}

describe('look strength stays continuous', () => {
  it.each([0.37, 0.62, 0.05, 0.999])(
    'stores the strength %s as given, not snapped to a detent',
    (value) => {
      const change = computeIntensityChange(createIntent(), value)

      expect(change.params.intensity).toBe(value)
      expect(change.shouldInvalidateExportGraph).toBe(true)
      expectNoViewFields(change.params)
    },
  )

  it('clamps out-of-range strengths to 0..1 and a non-number to the default', () => {
    const intent = createIntent({ intensity: 0.37 })

    expect(computeIntensityChange(intent, -0.2).params.intensity).toBe(0)
    expect(computeIntensityChange(intent, 1.4).params.intensity).toBe(1)
    expect(computeIntensityChange(intent, Number.NaN).params.intensity).toBe(
      DEFAULT_LOOK_INTENSITY,
    )
    expect(
      computeIntensityChange(intent, Number.POSITIVE_INFINITY).params.intensity,
    ).toBe(DEFAULT_LOOK_INTENSITY)
  })

  it('returns the same intent when the strength is unchanged', () => {
    const intent = createIntent({ intensity: 0.62 })
    const change = computeIntensityChange(intent, 0.62)
    expect(change.params).toBe(intent)
    expect(change.shouldInvalidateExportGraph).toBe(false)
  })
})

describe('user tone and color updates', () => {
  it('merges a tone patch into the color intent and clamps it', () => {
    const intent = createIntent({ intensity: 0.37, userTemperature: 12 })
    const change = computeToneParams(intent, {
      userContrast: 140,
      userExposureEv: 1,
    })

    expect(change.params).toEqual({
      ...intent,
      userContrast: 100,
      userExposureEv: 1,
    })
    expect(change.shouldClearExportResult).toBe(true)
    expectNoViewFields(change.params)
  })

  it('reads a non-finite tone field as neutral', () => {
    const intent = createIntent({ userContrast: 30 })
    const change = computeToneParams(intent, { userContrast: Number.NaN })

    expect(change.params.userContrast).toBe(0)
    expect(change.shouldClearExportResult).toBe(true)
  })

  it('merges a color patch into the color intent and keeps the strength', () => {
    const intent = createIntent({ intensity: 0.62 })
    const change = computeColorParams(intent, {
      userTemperature: 25,
      userVibrance: -10,
    })

    expect(change.params).toEqual({
      ...intent,
      userTemperature: 25,
      userVibrance: -10,
    })
    expect(change.params.intensity).toBe(0.62)
    expect(change.shouldClearExportResult).toBe(true)
    expectNoViewFields(change.params)
  })

  it('does not ask for an export clear when the patch changes nothing', () => {
    const intent = createIntent({ userTint: 4 })

    expect(computeColorParams(intent, { userTint: 4 })).toEqual({
      params: intent,
      shouldClearExportResult: false,
    })
    expect(computeToneParams(intent, {}).shouldClearExportResult).toBe(false)
  })
})
