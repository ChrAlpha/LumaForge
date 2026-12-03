import type { LUTContractSelection } from '@lumaforge/luma-color-runtime'
import {
  ciede2000,
  createTableLook,
  generateIdentityLUT,
  parseCubeLUT,
  srgbToCielab,
  TRANSFER_FUNCTIONS,
} from '@lumaforge/luma-color-runtime'
import {
  fingerprintLook,
  lookIdentity,
  sha256Hex,
} from '@lumaforge/render-engine/manifest'
import fc from 'fast-check'
import { expect, it } from 'vitest'

import {
  canonicalLumixCardFilename,
  compileLook,
  copyLookTestSet,
  LumixCardBaseError,
  measureLookFidelity,
  panasonicLumixCube as target,
  parseLookFidelityReport,
  prepareArtifactVerification,
  renderLookReference,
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
    const verified = await verifyArtifact(look, artifact!.bytes, {
      report: report!,
    })
    expect(verified.comparison?.status).toBe('match')
    const edited = await verifyArtifact(
      look,
      new TextEncoder().encode(`${text}\n`),
      { report: report! },
    )
    expect(edited.comparison).toMatchObject({
      status: 'mismatch',
      mismatches: ['artifact'],
    })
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
    encode(table: ReturnType<typeof target.fit>, name: string) {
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

it.each([
  ['one edited scalar', 2, 1e-5],
  ['a signed zero', 2, -0],
  ['a different grid', 3, 0],
] as const)(
  'verifies %s without attributing resampling',
  async (_, size, value) => {
    const look = fixture(2, vlog, () => 0)
    const data = new Float32Array(size ** 3 * 3)
    data[0] = value
    const bytes = target.encode({ size, data }, 'Black')
    const { report } = await verifyArtifact(look, bytes)
    expect(report.exact_eligibility).toEqual({ nodes: 'different' })
    expect(report.verdict).toBe('close')
    expect(report.labels).toContain('nodes-differ-from-look')
    expect(report.labels.some((label) => label.startsWith('resampled-'))).toBe(
      false,
    )
    expect(
      (await verifyArtifact(look, bytes, { report })).comparison?.status,
    ).toBe('match')
  },
)

it('reproduces a recorded fit even when resampling yields bit-identical nodes', async () => {
  const look = fixture(
    33,
    { role: 'display-look', inputProfile: 'display-srgb' },
    () => 0,
  )
  const compiled = await compileLook(look, target, { title: 'Black' })
  const bytes = compiled.artifact!.bytes
  const fresh = (await verifyArtifact(look, bytes)).report
  expect(fresh.exact_eligibility).toEqual({ nodes: 'copied' })
  expect(fresh.verdict).toBe('exact')
  const reproduced = await verifyArtifact(look, bytes, {
    report: compiled.report!,
  })
  expect(reproduced.comparison?.status).toBe('match')
  expect(reproduced.report.exact_eligibility).toEqual({
    nodes: 'resampled',
    source_grid: 33,
    artifact_grid: 33,
  })
  expect(reproduced.report.labels).toContain('resampled-33-to-33')
  expect(reproduced.report.verdict).toBe('close')
})

it('names the same bytes after hashing and resolves case-insensitive collisions', () => {
  const title = 'Héllo, Film!'
  const digest = sha256Hex(target.encode(fixture(17).operator, title))
  const first = target.delivery.cardFilename(title, digest)
  expect(first).toBe('HELLOFIL.CUBE')
  const occupied = new Map([[first.toLowerCase(), null]])
  const second = target.delivery.cardFilename(title, digest, occupied)
  expect(second).toBe(`HELL${digest.slice(0, 4).toUpperCase()}.CUBE`)
  occupied.set(second, null)
  const third = target.delivery.cardFilename(title, digest, occupied)
  expect(third).toMatch(/^[A-Z0-9]{1,8}\.CUBE$/)
  expect(new Set([first, second, third]).size).toBe(3)
})

it('folds only ASCII letters in a complete 8.3 LUMIX card filename', () => {
  expect(canonicalLumixCardFilename('a1B2c3D4.CuBe')).toBe('A1B2C3D4.CUBE')
  for (const name of [
    '.CUBE',
    '123456789.CUBE',
    'A_B.CUBE',
    'A.CUB',
    'A.CUBE\n',
    'ſ.CUBE',
    'K.CUBE',
    'ß.CUBE',
  ])
    expect(canonicalLumixCardFilename(name), name).toBeNull()
})

it('counts only valid ASCII card names as occupied and skips reserved device names', () => {
  const digest = 'abcd'.repeat(16)
  const occupied = new Map<string, string | null>([['ß.CUBE', null]])
  expect(target.delivery.cardFilename('SS', digest, occupied)).toBe('SS.CUBE')
  occupied.set('sS.cUbE', digest)
  expect(target.delivery.cardFilename('SS', digest, occupied)).toBe('SS.CUBE')
  occupied.set('sS.cUbE', null)
  expect(target.delivery.cardFilename('SS', digest, occupied)).toBe(
    'SSABCD.CUBE',
  )
  for (const stem of ['con', 'PRN', 'aux', 'NuL', 'com1', 'LpT9'])
    expect(target.delivery.cardFilename(stem, digest)).toBe(
      `${stem.toUpperCase()}ABCD.CUBE`,
    )
})

it('measures the camera input independently of the source domain at zero strength', async () => {
  const unit = fixture(33)
  const narrow = {
    ...unit,
    operator: { ...unit.operator, domainMax: [0.15, 0.15, 0.15] as const },
  }
  const compile = (look: typeof unit) =>
    compileLook(look, target, {
      title: 'Domain',
      intensity: 0,
      acceptApproximate: true,
    })
  const [a, b] = await Promise.all([compile(unit), compile(narrow)])
  expect(b.report?.artifact).toEqual(a.report?.artifact)
  expect(b.report?.encoding).toEqual(a.report?.encoding)
  expect(b.report?.pipeline).toEqual(a.report?.pipeline)
  expect(a.report?.verdict).toBe('approximate')
  expect(b.report?.verdict).toBe(a.report?.verdict)
})

it('measures a display-look encoding on all scene samples under each interpolation', () => {
  const look = fixture(17, {
    role: 'display-look',
    inputProfile: 'display-srgb',
  })
  const table = target.fit(look, 1, {})
  const set = copyLookTestSet()
  for (const mode of target.interpolations) {
    const report = measureLookFidelity({
      look,
      intensity: 1,
      artifact: null,
      target: { id: target.id, version: 1, options: { grid: 33 } },
      exact_eligibility: target.describe(table, look, 1).eligibility,
      encoding: target.renderEncoding(table, set, mode),
      pipeline: {
        model: target.models[0].model,
        encodedSrgb: target.renderPipeline(table, set, mode),
      },
    })
    expect(report.encoding?.overall.n).toBe(set.identity.sample_count)
    expect(report.encoding?.overall.p95).toBeCloseTo(
      report.pipeline!.overall.p95,
      4,
    )
  }
})

it('exposes peak compression versus per-channel clipping at the two over-range blue highlights', async () => {
  const look = fixture(33)
  const reference = renderLookReference(look, 1).encodedSrgb
  const table = target.fit(look, 1, {})
  const set = copyLookTestSet()
  const cases = [
    {
      i: 836,
      raw: [0.815075673, 0.848195755, 1.042243382],
      distance: 2.840583,
    },
    { i: 843, raw: [0.887720706, 0.920856475, 1.1149397], distance: 9.027893 },
  ]
  for (const mode of target.interpolations) {
    const encoding = target.renderEncoding(table, set, mode)
    const pipeline = target.renderPipeline(table, set, mode)
    for (const { i, raw, distance } of cases) {
      const rgb = (band: Float64Array) =>
        [band[3 * i], band[3 * i + 1], band[3 * i + 2]] as const
      const ref = rgb(reference)
      for (let c = 0; c < 3; c++) {
        expect(ref[c]).toBeCloseTo(raw[c] / raw[2], 5)
        expect(rgb(encoding)[c]).toBeCloseTo(Math.min(1, raw[c]), 5)
        expect(rgb(pipeline)[c]).toBeCloseTo(Math.min(1, raw[c]), 5)
      }
      expect(
        ciede2000(srgbToCielab(ref), srgbToCielab(rgb(pipeline))),
      ).toBeCloseTo(distance, 5)
    }
  }
  expect(
    (await compileLook(look, target, { title: 'Identity' })).report?.verdict,
  ).toBe('close')
})

it('encodes a readable LUMIX header for arbitrary look titles', () => {
  const table = fixture(2).operator
  const titles = fc.oneof(
    fc.string({ unit: 'binary' }),
    fc
      .array(
        fc.constantFrom(
          '"',
          '#',
          'LUMIXPHOTOSTYLE',
          '\n',
          '\r',
          '\t',
          '\0',
          '画',
          '🎞️',
          'Film',
          ' ',
        ),
      )
      .map((parts) => parts.join('')),
  )
  fc.assert(
    fc.property(titles, (title) => {
      const bytes = target.encode(table, title)
      const [line, tag] = new TextDecoder().decode(bytes).split('\n')
      expect(line).toMatch(/^TITLE "[ !\x24-\x7E]+"$/)
      expect(line.length).toBeLessThanOrEqual(250)
      expect(tag).toBe('#LUMIXPHOTOSTYLE VLOG')
      expect(target.decode(bytes).data).toEqual(table.data)
    }),
    {
      examples: [
        ['A'.repeat(10000)],
        ['Film #LUMIXPHOTOSTYLE'],
        ['"\r\n#🎞️\0'],
        [''],
      ],
    },
  )
})

it('tells a cube with no unadjusted V-Log card base apart from a file that does not read', async () => {
  const cube = (lines: string[]) =>
    new TextEncoder().encode(
      [
        ...lines,
        'LUT_3D_SIZE 17',
        ...Array.from({ length: 17 ** 3 }).fill('0 0 0'),
      ].join('\n'),
    )
  // A look's own cube is recognized by its size line, and is no card file.
  await expect(prepareArtifactVerification(cube([]))).rejects.toBeInstanceOf(
    LumixCardBaseError,
  )
  await expect(
    prepareArtifactVerification(new TextEncoder().encode('LUT_3D_SIZE 2\n0 0')),
  ).rejects.not.toBeInstanceOf(LumixCardBaseError)
})
