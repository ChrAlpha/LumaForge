import { describe, expect, it } from 'vitest'

import {
  parseBrowserCube,
  prepareLoadedLUT,
} from '~/lib/lut/profile-resolution'

import { createTestCube, testLutAsset } from '../../test-support/builders'
import {
  buildLUTContractSelectionState,
  DEFAULT_LOOK_INTENSITY,
  LOOK_INTENSITY_PRESETS,
  toCustomStyle,
} from './style-system'

function parseLoadedCube(...args: Parameters<typeof parseBrowserCube>) {
  return prepareLoadedLUT(parseBrowserCube(...args))
}

function makeCube(title: string, comments: string[] = []) {
  return [
    ...comments.map((comment) => `# ${comment}`),
    createTestCube(title),
  ].join('\n')
}

describe('style-system', () => {
  it.each([17, 33, 65] as const)(
    'derives the %s-grid fixture and its look from the same parsed table',
    (dimension) => {
      const asset = testLutAsset({ dimension })
      expect(asset.dimension).toBe(dimension)
      expect(asset.lookResult).toMatchObject({
        ok: true,
        look: { operator: { size: dimension } },
      })
    },
  )

  it.each([2, 25])(
    'keeps the LUMIX format and %i-point grid in the session',
    (size) => {
      const cube = [
        'TITLE "Camera"',
        '#LUMIXPHOTOSTYLE VLOG',
        `LUT_3D_SIZE ${size}`,
        '0 0 0\n'.repeat(size ** 3),
      ].join('\n')
      expect(toCustomStyle(parseLoadedCube(cube)).lutAsset).toMatchObject({
        format: 'lumix-cube',
        dimension: size,
      })
    },
  )

  it('names the strength presets and starts a look at Standard', () => {
    expect(LOOK_INTENSITY_PRESETS).toEqual({
      light: 0.4,
      standard: 0.7,
      strong: 1,
    })
    expect(DEFAULT_LOOK_INTENSITY).toBe(0.7)
    const style = toCustomStyle(parseLoadedCube(makeCube('Any')))
    expect(style).toMatchObject({
      currentIntensity: 0.7,
      defaultIntensity: 0.7,
    })
  })

  it('carries the parsed contract and identity as the LUT asset', () => {
    const lut = parseLoadedCube(
      makeCube('Camera LUT', [
        'LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
        'LUMAFORGE_ROLE=combined-look-output',
        'LUMAFORGE_OUTPUT_GAMUT=srgb-rec709',
        'LUMAFORGE_OUTPUT_TRANSFER=bt709',
        'LUMAFORGE_OUTPUT_RANGE=full',
      ]),
      { sourceName: 'Panasonic_VLog_to_Rec709.cube' },
    )

    const source = {
      kind: 'file',
      format: 'cube',
      filename: 'Panasonic_VLog_to_Rec709.cube',
      sha256: 'a'.repeat(64),
    } as const
    const style = toCustomStyle({ ...lut, lookSource: source })

    expect(style.lutAsset).toEqual({
      format: 'cube',
      dimension: 17,
      title: 'Camera LUT',
      profileResolution: lut.profileResolution,
      lookResult: lut.lookResult,
      fingerprint: lut.fingerprint,
      source,
      sourceName: 'Panasonic_VLog_to_Rec709.cube',
    })
    expect(style.lutAsset.profileResolution).toMatchObject({
      kind: 'confirmed',
      confidence: 'metadata',
      contract: { inputProfile: 'panasonic-vgamut-vlog' },
    })
  })

  it('builds an unknown LUT profile selection state for unresolved LUTs', () => {
    const lut = parseLoadedCube(makeCube('Client Secret Sauce'), {
      sourceName: 'unknown-look.cube',
    })

    expect(buildLUTContractSelectionState(lut)).toEqual({
      status: 'unknown',
      fingerprint: lut.fingerprint,
      title: 'Client Secret Sauce',
      sourceName: 'unknown-look.cube',
    })
  })
})
