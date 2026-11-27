// @vitest-environment node
import { TRANSFER_FUNCTIONS } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { makeImage, scenarios } from './fixtures.mjs'

describe('webGPU validation scenarios', () => {
  const names = scenarios(Object.keys(TRANSFER_FUNCTIONS)).map(
    (scenario) => scenario.name,
  )

  it('keeps the technical original and the neutral scene', () => {
    expect(names).toEqual(expect.arrayContaining(['neutral', 'original']))
    expect(new Set(names).size).toBe(names.length)
  })

  it('renders no scenario through a shader compare', () => {
    for (const scenario of scenarios(Object.keys(TRANSFER_FUNCTIONS))) {
      expect(scenario.name).not.toMatch(/^compare-/)
      expect(scenario.params).not.toHaveProperty('compareSplit')
    }
  })

  it('renders the linear ProPhoto u16 input the app uploads', () => {
    expect(makeImage()).toMatchObject({
      layout: 'rgb-u16',
      colorSpace: 'linear-prophoto-rgb',
    })
    expect(makeImage().data).toBeInstanceOf(Uint16Array)
  })

  it('has an export reference for every scene with a supported look', async () => {
    const { resolveExportColorGraph } =
      await import('@lumaforge/luma-color-runtime')
    const uncovered = scenarios(Object.keys(TRANSFER_FUNCTIONS))
      .filter((scenario) => {
        if (scenario.exportRefused) return false
        const graph = resolveExportColorGraph({
          styleKind: 'none',
          intensity: 1,
          ...scenario.params,
          lut: scenario.lut ?? null,
        })
        return !graph.supported
      })
      .map((scenario) => scenario.name)
    expect(uncovered).toEqual([])
  })

  it('compares every LUT export refuses to a stripped reference', async () => {
    const { resolveExportColorGraph } =
      await import('@lumaforge/luma-color-runtime')
    const refused = scenarios(Object.keys(TRANSFER_FUNCTIONS)).filter(
      (scenario) =>
        scenario.lut &&
        !resolveExportColorGraph({
          styleKind: 'custom',
          ...scenario.params,
          lut: scenario.lut,
        }).supported,
    )
    expect(refused.map((scenario) => scenario.name)).toEqual(
      expect.arrayContaining([
        'transfer-output-linear',
        'lut-refused-display-linear-output',
        'lut-refused-input-unconfirmed',
      ]),
    )
    for (const scenario of refused) expect(scenario.exportRefused).toBe(true)
    // Refused looks run at partial strength over adjusted user color.
    for (const scenario of refused.filter((s) =>
      s.name.startsWith('lut-refused-'),
    )) {
      expect(scenario.params.intensity).toBeGreaterThan(0)
      expect(scenario.params.intensity).toBeLessThan(1)
      expect(scenario.params.userExposureEv).not.toBe(0)
      expect(scenario.params.userTemperature).not.toBe(0)
      expect(scenario.params.userSaturation).not.toBe(0)
      expect(
        Object.keys(scenario.params.selectiveColor ?? {}),
      ).not.toHaveLength(0)
    }
    const refusedNames = refused.map((scenario) => scenario.name)
    for (const scenario of scenarios(Object.keys(TRANSFER_FUNCTIONS)))
      if (scenario.exportRefused) expect(refusedNames).toContain(scenario.name)
  })
})
