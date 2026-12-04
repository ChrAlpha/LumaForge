import type {
  ColorGamutId,
  LUTColorProfile,
} from '@lumaforge/luma-color-runtime'
import {
  getGamutMatrix,
  getLUTColorProfile,
  mat3ToColumnMajor,
  NEUTRAL_USER_COLOR_INTENT,
  TIER1_LUT_COLOR_PROFILES,
} from '@lumaforge/luma-color-runtime'
import {
  LUT_RANGE_UNIFORMS,
  LUT_ROLE_UNIFORMS,
  LUT_TRANSFER_UNIFORMS,
} from '@lumaforge/luma-color-runtime/wgsl'
import { describe, expect, it } from 'vitest'

import { testLook } from '~/lib/lut/look.fixture'

import { resolveGpuPreviewLook } from './lut-profile'

const CUSTOM = {
  intensity: 0.37,
  ...NEUTRAL_USER_COLOR_INTENT,
  userExposureEv: 0.5,
} as const

function drawn(profile: LUTColorProfile) {
  const lut = testLook(profile)
  const look = resolveGpuPreviewLook(CUSTOM, lut)
  expect(look.lut).toBe(lut)
  return look.uniforms
}

function expectGamutMatrix(
  matrix: Float32Array,
  from: ColorGamutId,
  to: ColorGamutId,
) {
  const expected =
    from === to
      ? [1, 0, 0, 0, 1, 0, 0, 0, 1]
      : Array.from(mat3ToColumnMajor(getGamutMatrix(from, to)))
  expect(Array.from(matrix)).toEqual(expected)
}

describe('webGPU LUT uniforms', () => {
  it.each(
    TIER1_LUT_COLOR_PROFILES.filter(
      (profile) => profile.role === 'display-look',
    ),
  )('draws Tier 1 display profile $id in its table space', (profile) => {
    const uniforms = drawn(profile)
    expect(uniforms.lutRole).toBe(LUT_ROLE_UNIFORMS['display-look'])
    expect(uniforms.lutInputTransfer).toBe(
      LUT_TRANSFER_UNIFORMS[profile.inputTransfer],
    )
    expect(uniforms.lutOutputTransfer).toBe(
      LUT_TRANSFER_UNIFORMS[profile.outputTransfer ?? profile.inputTransfer],
    )
    expectGamutMatrix(
      uniforms.inputToLutGamut,
      'srgb-rec709',
      profile.inputGamut,
    )
    expectGamutMatrix(
      uniforms.lutOutputToDisplayGamut,
      profile.outputGamut ?? profile.inputGamut,
      'srgb-rec709',
    )
  })

  it('keeps a non-sRGB display look transfer on both sides', () => {
    const uniforms = drawn(getLUTColorProfile('rec709-gamma24')!)
    expect(uniforms.lutInputTransfer).toBe(LUT_TRANSFER_UNIFORMS.gamma24)
    expect(uniforms.lutOutputTransfer).toBe(LUT_TRANSFER_UNIFORMS.gamma24)
    expect(uniforms.lutInputRange).toBe(LUT_RANGE_UNIFORMS.full)
    expect(uniforms.lutOutputRange).toBe(LUT_RANGE_UNIFORMS.full)
  })

  it('converts a display look with a declared wide output gamut back to sRGB like export', () => {
    const uniforms = drawn({
      ...getLUTColorProfile('display-srgb')!,
      id: 'test-display-p3-output',
      outputGamut: 'display-p3',
      outputTransfer: 'srgb',
      outputRange: 'full',
    })
    expectGamutMatrix(
      uniforms.lutOutputToDisplayGamut,
      'display-p3',
      'srgb-rec709',
    )
  })

  it('maps a combined output contract to its transfers, role, ranges and input gamut', () => {
    const profile: LUTColorProfile = {
      ...getLUTColorProfile('panasonic-vgamut-vlog')!,
      role: 'combined-look-output',
      inputRange: 'legal',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'bt709',
      outputRange: 'full',
    }
    const uniforms = drawn(profile)
    expect(uniforms).toMatchObject({
      lutRole: LUT_ROLE_UNIFORMS['combined-look-output'],
      lutInputTransfer: LUT_TRANSFER_UNIFORMS['v-log'],
      lutOutputTransfer: LUT_TRANSFER_UNIFORMS.bt709,
      lutInputRange: LUT_RANGE_UNIFORMS.legal,
      lutOutputRange: LUT_RANGE_UNIFORMS.full,
    })
    expectGamutMatrix(
      uniforms.inputToLutGamut,
      'prophoto-rgb',
      profile.inputGamut,
    )
    expectGamutMatrix(
      uniforms.lutOutputToDisplayGamut,
      'srgb-rec709',
      'srgb-rec709',
    )
  })
})

describe('webGPU drawn look per look', () => {
  const INTENTS = [
    CUSTOM,
    { ...NEUTRAL_USER_COLOR_INTENT, intensity: 0 },
    { ...NEUTRAL_USER_COLOR_INTENT, intensity: 1, userSaturation: -40 },
  ]

  it('draws a look it has drawn before as the policy draws it afresh', () => {
    const lut = testLook()
    resolveGpuPreviewLook(CUSTOM, lut)
    for (const intent of INTENTS) {
      // A copy of the look has no verdict yet, so the policy runs again.
      expect(resolveGpuPreviewLook(intent, lut)).toEqual(
        resolveGpuPreviewLook(intent, { ...lut }),
      )
      expect(resolveGpuPreviewLook(intent, lut).intensity).toBe(
        intent.intensity,
      )
    }
    expect(resolveGpuPreviewLook(CUSTOM, null).intensity).toBe(0)
  })

  it('refuses a look the policy refuses on every ask', () => {
    const lut = testLook()
    const data = new Float32Array(lut.operator.data)
    data[4] = Number.NaN
    const refused = { ...lut, operator: { ...lut.operator, data } }
    for (const intent of INTENTS)
      expect(() => resolveGpuPreviewLook(intent, refused)).toThrow(
        'unsupported-pipeline',
      )
  })
})
