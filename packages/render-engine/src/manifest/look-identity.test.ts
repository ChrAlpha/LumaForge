// @vitest-environment node
import { createHash } from 'node:crypto'

import {
  createTableLook,
  generateIdentityLUT,
  NEUTRAL_SELECTIVE_COLOR,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { expect, it } from 'vitest'

import {
  captureRenderGraph,
  colorGraphIdentity,
  describeColorGraph,
} from './color-graph-descriptor'
import {
  fingerprintLook,
  IdentifiedLook,
  lookIdentity,
  lookIdentityFromDescriptor,
} from './look-identity'

const cases = [
  {
    name: 'ARRI LogC3 scene-creative',
    contract: {
      role: 'scene-creative',
      inputProfile: 'arri-awg3-logc3',
      outputGamut: 'arri-wide-gamut-3',
      outputTransfer: 'logc3',
      outputRange: 'full',
    },
    size: 33,
    dataSha256:
      '54af5930c4ef53bbed33f6ff2079fc3f0401a1edf728987c1969ee51b08b8409',
    lookSha256:
      'f1b41dd69851e8d79a5f0945e7693192357257036d7b86e2cfbb652d4e376a4c',
  },
  {
    name: 'display sRGB',
    contract: { role: 'display-look', inputProfile: 'display-srgb' },
    size: 17,
    dataSha256:
      '2b7e2579a4310442db8c108836917920e8cac273108a78088495057efd05bf6e',
    lookSha256:
      'b46e7b8badc3932f74ab8e83c714d667aaaf1990688d12f0f1c9d8a34756262e',
  },
] as const

it('digests a table view by its float32-le samples, signed zero and subnormals included', () => {
  const created = createTableLook(generateIdentityLUT(2), {
    role: 'display-look',
    inputProfile: 'display-srgb',
  })
  if (!created.ok) throw new Error(created.issues[0].message)
  const specials = [-0, 1e-45, -1.1754942e-38, 3.4028235e38, -1, 0.1, 0]
  // A view into a larger buffer, as a caller's table may be.
  const data = new Float32Array(2 ** 3 * 3 + 5).subarray(5)
  for (let i = 0; i < data.length; i += 1) {
    data[i] = specials[i % specials.length]!
  }
  const encoded = new DataView(new ArrayBuffer(data.length * 4))
  for (let i = 0; i < data.length; i += 1) {
    encoded.setFloat32(i * 4, data[i]!, true)
  }

  const record = lookIdentity({
    ...created.look,
    operator: { ...created.look.operator, data },
  })

  expect(record.operator).toMatchObject({
    data_length: 24,
    data_sha256: createHash('sha256')
      .update(new Uint8Array(encoded.buffer))
      .digest('hex'),
  })
})

it.each(cases)(
  'reconstructs the $name golden from its descriptor',
  (example) => {
    const table = generateIdentityLUT(example.size)
    // A display table with a declared red-channel bias, in red-fastest CUBE order.
    if (example.contract.role === 'display-look') {
      for (let i = 0; i < table.data.length; i += 3) table.data[i] *= 0.75
    }
    const result = createTableLook(table, example.contract)
    if (!result.ok) throw new Error(result.issues[0].message)
    const record = lookIdentity(result.look)
    expect(record).toEqual({
      look_identity_version: 1,
      contract: result.look.contract,
      operator: {
        kind: 'table3d',
        size: example.size,
        domain_min: [0, 0, 0],
        domain_max: [1, 1, 1],
        data_length: example.size ** 3 * 3,
        data_encoding: 'float32-le',
        data_sha256: example.dataSha256,
      },
    })
    expect(fingerprintLook(record)).toBe(example.lookSha256)
    const graph = resolveExportColorGraph({
      look: result.look,
      intensity: 0.37,
      selectiveColor: NEUTRAL_SELECTIVE_COLOR,
    })
    if (!graph.supported) throw new Error(graph.message)
    expect(
      lookIdentityFromDescriptor(
        JSON.parse(JSON.stringify(describeColorGraph(graph))),
      ),
    ).toEqual(record)

    table.data[1] += 0.03125
    expect(fingerprintLook(lookIdentity(result.look))).not.toBe(
      example.lookSha256,
    )
  },
)

it('fingerprints the samples in the render graph independently of the acquired look hash', () => {
  const raw = createTableLook(generateIdentityLUT(17), cases[1].contract)
  if (!raw.ok) throw new Error(raw.issues[0].message)
  const owned = new IdentifiedLook(raw.look)
  const graph = resolveExportColorGraph({
    look: owned,
    intensity: 1,
    selectiveColor: NEUTRAL_SELECTIVE_COLOR,
  })
  if (!graph.supported) throw new Error(graph.message)
  const before = colorGraphIdentity(graph)
  expect(fingerprintLook(lookIdentityFromDescriptor(before.descriptor)!)).toBe(
    owned.lookSha256,
  )
  const table = graph.steps.find((step) => step.kind === 'lut3d')!
  table.data[0] = 0.25
  const after = colorGraphIdentity(graph)
  expect(after.fingerprint).not.toBe(before.fingerprint)
  const rendered = fingerprintLook(
    lookIdentityFromDescriptor(after.descriptor)!,
  )
  expect(rendered).toBe(fingerprintLook(lookIdentity(owned)))
  expect(rendered).not.toBe(owned.lookSha256)
})

it('owns the samples of a shared-buffer table and describes them before rendering', () => {
  const table = generateIdentityLUT(17)
  const shared = new Float32Array(new SharedArrayBuffer(table.data.byteLength))
  shared.set(table.data)
  const look = createTableLook({ ...table, data: shared }, cases[1].contract)
  if (!look.ok) throw new Error(look.issues[0].message)
  const graph = resolveExportColorGraph({
    look: look.look,
    intensity: 1,
    selectiveColor: NEUTRAL_SELECTIVE_COLOR,
  })
  if (!graph.supported) throw new Error(graph.message)
  shared[0] = 0.25
  const captured = captureRenderGraph(graph)
  shared[0] = 0
  table.domainMin[0] = -1
  const rendered = captured.graph.steps.find((step) => step.kind === 'lut3d')!
  expect(rendered.data[0]).toBe(0.25)
  expect(rendered.domainMin[0]).toBe(0)
  expect(captured.descriptor).toEqual(describeColorGraph(captured.graph))
  expect(captured.descriptor).not.toEqual(describeColorGraph(graph))
})
