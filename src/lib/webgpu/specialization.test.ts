import type { ColorGraphIntent, LUTData } from '@lumaforge/luma-color-runtime'
import {
  getLUTColorProfile,
  parseCubeLUT,
  toLUTData,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import {
  getShaderSpecialization,
  getShaderSpecializationKey,
} from './specialization'
import type { GpuPreviewParams } from './uniforms'
import { DEFAULT_PARAMS } from './uniforms'

function lut(): LUTData {
  const cube = `LUT_3D_SIZE 2\n${'0 0 0\n'.repeat(8)}`
  return {
    ...toLUTData(parseCubeLUT(cube)),
    profileResolution: {
      kind: 'confirmed',
      confidence: 'user',
      profile: getLUTColorProfile('display-srgb')!,
    },
  }
}

describe('shader specialization features', () => {
  it('keeps numeric edits and the preview output out of the cache key', () => {
    const a = getShaderSpecialization(
      {
        ...DEFAULT_PARAMS,
        userSaturation: 1,
      },
      null,
    )
    // The output rides along with the intent; it never reaches the key.
    const withView: GpuPreviewParams = {
      ...DEFAULT_PARAMS,
      userExposureEv: 2,
      userContrast: 50,
      userSaturation: -90,
      intensity: 0.2,
      output: 'technical-original',
    }
    const b = getShaderSpecialization(withView, lut())
    expect(getShaderSpecializationKey(a)).toBe(getShaderSpecializationKey(b))
    expect(a).toEqual({
      useLut: false,
      selectiveColorActive: false,
      saturationActive: true,
      vibranceActive: false,
    })
  })

  it('matches f32 neutral saturation and keeps nonneutral values dynamic', () => {
    for (const value of [0, -0, 1e-50, -1e-50]) {
      expect(
        getShaderSpecialization(
          { ...DEFAULT_PARAMS, userSaturation: value, userVibrance: value },
          null,
        ),
      ).toMatchObject({ saturationActive: false, vibranceActive: false })
    }
    for (const value of [1, -1, 1e-20, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        getShaderSpecialization(
          { ...DEFAULT_PARAMS, userSaturation: value, userVibrance: value },
          null,
        ),
      ).toMatchObject({ saturationActive: true, vibranceActive: true })
    }
  })

  it('uses the same normalized HSL activation as the texture uploader', () => {
    const selectiveColor = {
      red: { hue: Number.NaN, saturation: 0, lightness: -0 },
    } as NonNullable<ColorGraphIntent['selectiveColor']>
    expect(
      getShaderSpecialization({ ...DEFAULT_PARAMS, selectiveColor }, null)
        .selectiveColorActive,
    ).toBe(false)
    const active = {
      ...selectiveColor,
      red: { hue: 0, saturation: 0, lightness: 1e-20 },
    }
    expect(
      getShaderSpecialization(
        { ...DEFAULT_PARAMS, selectiveColor: active },
        null,
      ).selectiveColorActive,
    ).toBe(true)
  })

  it('only enables a custom LUT after its contract is renderable', () => {
    const params = { ...DEFAULT_PARAMS, styleKind: 'custom' as const }
    const source = lut()
    expect(getShaderSpecialization(params, source)).toMatchObject({
      useLut: true,
    })
    for (const profileResolution of [
      { kind: 'unknown' },
      { kind: 'recommended', recommendations: [] },
      { kind: 'unsupported-output', recommendations: [] },
    ] as const) {
      expect(
        getShaderSpecialization(params, {
          ...source,
          profileResolution,
        } as LUTData),
      ).toMatchObject({ useLut: false })
    }
    if (source.profileResolution.kind !== 'confirmed')
      throw new Error('Missing fixture contract')
    const incomplete = {
      ...source,
      profileResolution: {
        ...source.profileResolution,
        profile: {
          ...source.profileResolution.profile,
          role: 'technical-output' as const,
          outputTransfer: undefined,
        },
      },
    }
    expect(getShaderSpecialization(params, incomplete)).toMatchObject({
      useLut: false,
    })
  })

  it('keys resolved LUT contracts while leaving texels, domains and numeric edits dynamic', () => {
    const source = lut()
    const params = { ...DEFAULT_PARAMS, styleKind: 'custom' as const }
    const initial = getShaderSpecialization(params, source)
    expect(initial).toMatchObject({
      useLut: true,
      lutRole: 0,
      lutInputTransfer: 0,
      lutOutputTransfer: 0,
      lutInputRange: 0,
      lutOutputRange: 0,
    })
    expect(
      getShaderSpecializationKey(
        getShaderSpecialization(
          { ...params, userExposureEv: 2 },
          {
            ...source,
            domainMax: [2, 2, 2],
            data: new Float32Array(24).fill(0.4),
          },
        ),
      ),
    ).toBe(getShaderSpecializationKey(initial))
    if (source.profileResolution.kind !== 'confirmed')
      throw new Error('Missing fixture')
    const changed = {
      ...source,
      profileResolution: {
        ...source.profileResolution,
        profile: {
          ...source.profileResolution.profile,
          inputTransfer: 'n-log' as const,
          outputTransfer: 'bt709' as const,
          inputRange: 'legal' as const,
        },
      },
    }
    expect(getShaderSpecialization(params, changed)).toMatchObject({
      lutInputTransfer: 8,
      lutOutputTransfer: 1,
      lutInputRange: 1,
    })
    expect(
      getShaderSpecializationKey(getShaderSpecialization(params, changed)),
    ).not.toBe(getShaderSpecializationKey(initial))
  })

  it('keys the 16 combinations of LUT, HSL, saturation and vibrance independently', () => {
    const keys = new Set<string>()
    for (const useLut of [false, true])
      for (const selectiveColorActive of [false, true])
        for (const saturationActive of [false, true])
          for (const vibranceActive of [false, true]) {
            const descriptor = {
              useLut,
              selectiveColorActive,
              saturationActive,
              vibranceActive,
            }
            keys.add(getShaderSpecializationKey(descriptor))
          }
    expect(keys.size).toBe(16)
    expect(getShaderSpecializationKey()).toBe('generic')
  })
})
