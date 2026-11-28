// @vitest-environment node
import { createHash } from 'node:crypto'

import {
  createTableLook,
  generateIdentityLUT,
  NEUTRAL_SELECTIVE_COLOR,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { renderCpuPreviewFrame } from '../preview/preview-render'
import {
  colorGraphIdentity,
  describeColorGraph,
  fingerprintColorGraph,
} from './color-graph-descriptor'
import { tableLook } from './look.fixture'
import { COLOR_GRAPH_DESCRIPTOR_VERSION } from './render-manifest'

const exposure = { ev: 0, multiplier: 1, source: 'identity' as const }

function graphFor(input: { contrast?: number; lut?: boolean }) {
  const graph = resolveExportColorGraph({
    intensity: 1,
    look: input.lut ? tableLook() : null,
    rawRenderExposure: exposure,
    userContrast: input.contrast ?? 0,
    selectiveColor: NEUTRAL_SELECTIVE_COLOR,
  })
  if (!graph.supported) throw new Error(graph.message)
  return graph
}

describe('color-graph descriptor', () => {
  it('writes the current version with every executable step', () => {
    const descriptor = describeColorGraph(graphFor({ contrast: 10 }))
    expect(COLOR_GRAPH_DESCRIPTOR_VERSION).toBe(3)
    expect(Object.keys(descriptor).sort()).toEqual([
      'descriptor_version',
      'lut_profile',
      'output_gamut',
      'output_transfer',
      'steps',
    ])
    expect(descriptor.descriptor_version).toBe(COLOR_GRAPH_DESCRIPTOR_VERSION)
    expect(descriptor.lut_profile).toBeNull()
    expect(
      descriptor.steps.map((step) => (step as { kind: string }).kind),
    ).toEqual([
      'input-linear-prophoto',
      'raw-render-exposure',
      'user-color-balance',
      'user-exposure',
      'user-contrast',
      'user-regional-tone',
      'user-saturation',
      'user-selective-color',
      'output-srgb',
    ])
  })

  it('records the effective full range on both sides of the descriptor and in the rendered pixels', () => {
    const table = generateIdentityLUT(17)
    const data = Uint16Array.from(
      { length: 16 * 16 * 3 },
      (_, i) => (373 * i) % 65536,
    )
    function render(inputRange: 'unknown' | 'full') {
      const result = createTableLook(table, {
        role: 'display-look',
        inputProfile: 'display-srgb',
        inputRange,
      })
      if (!result.ok) throw new Error(result.issues[0].message)
      const graph = resolveExportColorGraph({
        look: result.look,
        intensity: 1,
        selectiveColor: NEUTRAL_SELECTIVE_COLOR,
      })
      if (!graph.supported) throw new Error(graph.message)
      const descriptor = describeColorGraph(graph)
      expect(descriptor.lut_profile?.input.range).toBe('full')
      expect(descriptor.steps).toContainEqual({
        kind: 'encode-lut-transfer',
        transfer: 'srgb',
        range: 'full',
      })
      return {
        descriptor,
        fingerprint: fingerprintColorGraph(descriptor),
        pixels: renderCpuPreviewFrame({ width: 16, height: 16, data, graph }),
      }
    }
    expect(render('unknown')).toEqual(render('full'))
  })

  it('keeps the fingerprint of a current descriptor', () => {
    expect(
      fingerprintColorGraph(describeColorGraph(graphFor({ contrast: 10 }))),
    ).toBe('ec606a800bb402daf1a4a6bc544246ebabb11ea8e898a8ce63637b55773e7d12')
  })

  it('is stable for equal graphs and differs when a step changes', () => {
    const a = fingerprintColorGraph(
      describeColorGraph(graphFor({ contrast: 10 })),
    )
    const b = fingerprintColorGraph(
      describeColorGraph(graphFor({ contrast: 10 })),
    )
    const c = fingerprintColorGraph(
      describeColorGraph(graphFor({ contrast: 11 })),
    )
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('records the LUT table digest, declared gamut and effective profile', () => {
    const descriptor = describeColorGraph(graphFor({ lut: true }))
    expect(descriptor.descriptor_version).toBe(COLOR_GRAPH_DESCRIPTOR_VERSION)
    const lutStep = descriptor.steps.find(
      (step) => (step as { kind: string }).kind === 'lut3d',
    ) as Record<string, unknown>
    expect(lutStep.data).toBeUndefined()
    expect(lutStep.data_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(lutStep.data_length).toBe(17 * 17 * 17 * 3)
    expect(descriptor.steps).toContainEqual({
      kind: 'gamut-to-lut-input',
      gamut: 'srgb-rec709',
    })
    expect(descriptor.steps).toContainEqual({
      kind: 'lut-output-to-srgb',
      transfer: 'srgb',
      range: 'full',
      role: 'display-look',
      intensity: 1,
    })
    expect(descriptor.lut_profile).toEqual({
      role: 'display-look',
      input: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
      output: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
    })
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor)
  })

  it('hashes just the LUT view in its declared float32-le encoding', () => {
    const graph = graphFor({ lut: true })
    const lut = graph.steps.find((step) => step.kind === 'lut3d')!
    const padded = new Float32Array(lut.data.length + 2).fill(42)
    const data = padded.subarray(1, -1)
    data.set(lut.data)
    data[0] = -0
    data[1] = -0.375
    lut.data = data

    const encoded = new DataView(new ArrayBuffer(data.byteLength))
    data.forEach((value, i) => encoded.setFloat32(i * 4, value, true))
    const digest = createHash('sha256')
      .update(new Uint8Array(encoded.buffer))
      .digest('hex')
    expect(describeColorGraph(graph).steps).toContainEqual(
      expect.objectContaining({
        kind: 'lut3d',
        data_encoding: 'float32-le',
        data_sha256: digest,
      }),
    )
  })

  it('produces a ColorGraphIdentity whose fingerprint matches its descriptor', () => {
    const identity = colorGraphIdentity(graphFor({}))
    expect(identity.fingerprint).toBe(
      fingerprintColorGraph(
        identity.descriptor as ReturnType<typeof describeColorGraph>,
      ),
    )
  })
})
