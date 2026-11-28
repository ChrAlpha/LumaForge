import type { LUTContractSelection } from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  generateIdentityLUT,
  parseCubeLUT,
  TRANSFER_FUNCTIONS,
} from '@lumaforge/luma-color-runtime'
import {
  fingerprintLook,
  lookIdentity,
  sha256Hex,
} from '@lumaforge/render-engine/manifest'
import { expect, it } from 'vitest'

import {
  compileLook,
  panasonicLumixCube as target,
  parseLookFidelityReport,
  verifyArtifact,
} from './index'

const vlog: LUTContractSelection = {
  role: 'technical-output',
  inputProfile: 'panasonic-vgamut-vlog',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'srgb',
  outputRange: 'full',
}
const identity = (x: number) => x
const displayCurve = (x: number) =>
  Math.min(
    1,
    Math.max(
      0,
      TRANSFER_FUNCTIONS.srgb.encode(TRANSFER_FUNCTIONS['v-log'].decode(x)),
    ),
  )

function fixture(size: number, contract = vlog, transfer = identity) {
  const table = generateIdentityLUT(size)
  table.data = table.data.map(transfer)
  const built = createTableLook(table, contract)
  if (!built.ok) throw new Error(built.issues[0].message)
  return built.look
}

it.each([2, 17, 33])(
  'retains the native %i³ grid, all float32 bits and the confirmed look identity',
  async (size) => {
    const look = fixture(size, vlog, displayCurve)
    look.operator.data[0] = -0
    const { report, artifact } = await compileLook(look, target, {
      title: 'Luma chrome',
    })
    expect(report?.verdict).toBe(size === 2 ? 'close' : 'exact')
    expect(report?.labels).toContain('interpolation-assumed')
    expect(report?.pipeline?.model).toEqual({
      id: 'lumix-vlog-ideal',
      version: 1,
      validation: 'spec',
    })
    expect(parseLookFidelityReport(report).ok).toBe(true)
    const text = new TextDecoder().decode(artifact!.bytes)
    expect(text.split('\n').slice(0, 3)).toEqual([
      'TITLE "Luma chrome"',
      '#LUMIXPHOTOSTYLE VLOG',
      `LUT_3D_SIZE ${size}`,
    ])
    expect(text.match(/^#/gm)).toHaveLength(1)
    const rebuilt = createTableLook(parseCubeLUT(text), vlog)
    expect(rebuilt.ok && fingerprintLook(lookIdentity(rebuilt.look))).toBe(
      report!.look_sha256,
    )
    const verified = verifyArtifact(look, artifact!.bytes, {
      filename: 'renamed.CUBE',
      report: report!,
    })
    expect(verified.comparison?.status).toBe('match')
    expect(
      verifyArtifact(look, new TextEncoder().encode(`${text}\n`), {
        filename: artifact!.filename,
        report: report!,
      }).comparison,
    ).toMatchObject({ status: 'mismatch', mismatches: ['artifact'] })
  },
)

it.each([
  ['V-Log 65³', 65, vlog, 1],
  ['Sony S-Log3', 33, { ...vlog, inputProfile: 'sony-sgamut3cine-slog3' }, 1],
  ['display', 33, { role: 'display-look', inputProfile: 'display-srgb' }, 1],
  ['PQ', 33, { ...vlog, outputGamut: 'rec2020', outputTransfer: 'pq' }, 1],
  ['HLG', 33, { ...vlog, outputGamut: 'rec2020', outputTransfer: 'hlg' }, 1],
  ['baked strength', 17, vlog, 0.5],
] as const)(
  'measures the compiled SDR rendition of %s',
  async (_, size, contract, intensity) => {
    const look = fixture(size, contract)
    const { report } = await compileLook(look, target, {
      title: 'Chart',
      intensity,
      acceptApproximate: true,
    })
    expect(report?.labels).toContain(`resampled-${size}-to-33`)
    expect(report?.reference.intensity).toBe(intensity)
    expect(report?.target.options.grid).toBe(33)
    expect(report?.pipeline?.overall.n).toBe(report?.test_set.sample_count)
    expect(report?.verdict).not.toBe('exact')
    expect(parseLookFidelityReport(report).ok).toBe(true)
  },
)

it('keeps the worse interpolation even on a copied grid, refuses before fitting an HDR input and gates approximate delivery', async () => {
  const textured = fixture(17)
  for (let i = 0; i < textured.operator.data.length; i++)
    textured.operator.data[i] = Math.floor(i / 3) % 2 ? 0.9 : 0.1
  const refused = await compileLook(textured, target, {
    title: 'Texture',
    acceptApproximate: true,
  })
  expect(refused.report?.verdict).toBe('refused')
  expect(refused.report?.labels).toContain('tetrahedral')
  expect(refused.artifact).toBeNull()
  const look = fixture(33, {
    role: 'display-look',
    inputProfile: 'display-srgb',
  })
  expect(await compileLook(look, target, { title: 'Display' })).toMatchObject({
    artifact: null,
    report: { verdict: 'approximate' },
  })
  const allowed = await compileLook(look, target, {
    title: 'Display',
    acceptApproximate: true,
  })
  expect(allowed.artifact?.sha256).toBe(allowed.report?.artifact?.sha256)
  const hdr = fixture(17, {
    role: 'technical-output',
    inputGamut: 'rec2020',
    inputTransfer: 'pq',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: 'full',
  })
  const unsupported = await compileLook(hdr, target, { title: 'HDR' })
  expect(unsupported).toMatchObject({
    artifact: null,
    refusal: { reason: 'unsupported-input' },
    report: { pipeline: null, verdict: 'refused' },
  })
})

it('measures the decoded bytes even when the encoder writes a different table', async () => {
  const look = fixture(17, vlog, displayCurve)
  const broken = {
    ...target,
    encode(table: ReturnType<typeof target.fit>, name: { title: string }) {
      return target.encode(
        { ...table, data: new Float32Array(table.data.length) },
        name,
      )
    },
  }
  expect(await compileLook(look, broken, { title: 'Changed' })).toMatchObject({
    artifact: null,
    report: { verdict: 'refused' },
  })
})

it('names card artifacts portably and resolves both case and short hash collisions', async () => {
  const table = fixture(17).operator
  const options = { title: 'Héllo, Film!' }
  const first = target.encode(table, options)
  expect(first.filename).toBe('HELLOFIL.CUBE')
  const occupied = new Map([[first.filename.toLowerCase(), null]])
  const second = target.encode(table, { ...options, occupied })
  expect(second.filename).toBe(
    `HELL${sha256Hex(second.bytes).slice(0, 4).toUpperCase()}.CUBE`,
  )
  occupied.set(second.filename, null)
  const third = target.encode(table, { ...options, occupied })
  expect(third.filename).toMatch(/^[A-Z0-9]{1,8}\.CUBE$/)
  expect(new Set([first.filename, second.filename, third.filename]).size).toBe(
    3,
  )
})
