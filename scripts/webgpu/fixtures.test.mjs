// @vitest-environment node
import { TRANSFER_FUNCTIONS } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { makeImage, resolveFixtureLook, scenarios } from './fixtures.mjs'

describe('webGPU validation scenarios', () => {
  const names = scenarios(Object.keys(TRANSFER_FUNCTIONS)).map(
    (scenario) => scenario.name,
  )

  it('keeps the technical original and the neutral scene', () => {
    expect(names).toEqual(expect.arrayContaining(['neutral', 'original']))
    expect(new Set(names).size).toBe(names.length)
  })

  it.each([2, 25])(
    'uploads a parsed %i-point LUMIX VLOG look in the agreement scenarios',
    (size) => {
      const scenario = scenarios(Object.keys(TRANSFER_FUNCTIONS)).find(
        (s) => s.name === `lumix-vlog-${size}`,
      )
      const { look } = resolveFixtureLook(scenario.lut)
      expect(look).toMatchObject({
        operator: { size },
        contract: {
          input: { gamut: 'v-gamut', transfer: 'v-log', range: 'full' },
        },
      })
    },
  )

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
        const { look, refusal } = resolveFixtureLook(scenario.lut)
        if (refusal) return true
        const graph = resolveExportColorGraph({
          intensity: 1,
          ...scenario.params,
          look,
        })
        return !graph.supported
      })
      .map((scenario) => scenario.name)
    expect(uncovered).toEqual([])
  })

  it('compares every LUT export refuses to a stripped reference', async () => {
    const refused = scenarios(Object.keys(TRANSFER_FUNCTIONS)).filter(
      (scenario) => resolveFixtureLook(scenario.lut).refusal,
    )
    expect(refused.map((scenario) => scenario.name)).toEqual(
      expect.arrayContaining([
        'lut-refused-technical-linear-output',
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

it('reproduces the recorded combined P3 look after display input admission changes', async () => {
  const { makeLut } = await import('./fixtures.mjs')
  const { createHash } = await import('node:crypto')
  const { resolveExportColorGraph, createRowBandProcessor } =
    await import('@lumaforge/luma-color-runtime')
  const {
    describeColorGraph,
    fingerprintColorGraph,
    fingerprintLook,
    lookIdentity,
    parseLookRecord,
  } = await import('@lumaforge/render-engine/manifest')
  const table = makeLut('combined-look-output', 'srgb')
  table.selection.inputGamut = 'display-p3'
  const { look } = resolveFixtureLook(table)
  const identity = lookIdentity(look)
  const look_sha256 =
    '1ca8e500b23a057f5fc355bc3d4ccecd86648becd79d576280858ae0d8a48e7f'
  expect(fingerprintLook(identity)).toBe(look_sha256)
  const recorded = parseLookRecord({
    schema: 'lumaforge.look.v1',
    title: 'Stored P3',
    identity,
    look_sha256,
    provenance: {
      contract_source: 'user',
      assumptions: [],
      source: {
        kind: 'file',
        format: 'cube',
        filename: 'p3.cube',
        sha256: '0'.repeat(64),
      },
    },
  })
  expect(recorded.ok).toBe(true)
  const image = makeImage()
  const graph = resolveExportColorGraph({
    look: { ...look, contract: recorded.record.identity.contract },
    intensity: 0.71,
    rawRenderExposure: {
      ev: image.renderExposureEv,
      multiplier: image.renderExposureMultiplier,
      source: 'user',
    },
  })
  expect(fingerprintColorGraph(describeColorGraph(graph))).toBe(
    '64735027ee1579eb0b5787b7c424b7e6a851dbd99e543cf404deab786b75167c',
  )
  const pixels = createRowBandProcessor({
    graph,
    width: image.width,
    rowBandRows: image.height,
  }).processUint16Rows(image.data, image.height)
  expect(createHash('sha256').update(pixels).digest('hex')).toBe(
    'd51124b181aca615573c65563e3d41cb41e4ee9928bddf9b7402cf5df508d992',
  )
})
