import { readFileSync } from 'node:fs'

import type { Look, LUTContractSelection } from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  generateIdentityLUT,
  TRANSFER_FUNCTIONS,
} from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import {
  adobeRgbTableXmp as target,
  ArtifactRecognitionError,
  artifactTarget,
  cameraRawFilename,
  COMPILE_TARGETS,
  compileLook,
  compileTargetById,
  panasonicLumixCube,
  prepareArtifactVerification,
  readAdobeXmp,
  resolveTargetOptions,
  TargetOptionError,
} from './index'
import {
  decodeAdobeTableText,
  encodeAdobeTableText,
} from './targets/adobe-table-text'
import { readAdobeXmpLut } from './targets/adobe-xmp-ingest'

const displaySrgb: LUTContractSelection = {
  role: 'display-look',
  inputProfile: 'display-srgb',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'srgb',
  outputRange: 'full',
}
const vlog: LUTContractSelection = {
  role: 'scene-creative',
  inputProfile: 'panasonic-vgamut-vlog',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'srgb',
  outputRange: 'full',
}
const identity = (x: number) => x
// A soft display grade: lifted blacks and a gentle highlight roll-off.
const fade = (x: number) => 0.06 + 0.88 * x ** 1.1

function fixture(size: number, contract = displaySrgb, map = identity): Look {
  const table = generateIdentityLUT(size)
  table.data = table.data.map(map)
  const built = createTableLook(table, contract)
  if (!built.ok) throw new Error(built.issues[0].message)
  return built.look
}

async function ingest(bytes: Uint8Array): Promise<Look> {
  const parsed = await readAdobeXmpLut(bytes, 'look.xmp')
  if (parsed.profileResolution.kind !== 'confirmed')
    throw new Error('Expected a confirmed table')
  const built = createTableLook(parsed, parsed.profileResolution.contract)
  if (!built.ok) throw new Error(built.issues[0].message)
  return built.look
}

const neon = new Uint8Array(
  readFileSync(new URL('./testing/neon-pink-and-blue.xmp', import.meta.url)),
)

describe('the Camera Raw RGBTable target', () => {
  it('copies a display look in its own table space and recompiles its ingest to the same bytes', async () => {
    const look = fixture(17)
    const compiled = await compileLook(look, target, { title: 'Studio Fade' })
    expect(compiled.refusal).toBeUndefined()
    const report = compiled.report!
    expect(report.exact_eligibility).toEqual({ nodes: 'copied' })
    expect(report.target).toEqual({
      id: 'adobe-rgbtable-xmp',
      version: 1,
      options: { grid: 17, table_space: 'srgb/srgb' },
    })
    expect(report.pipeline?.model).toEqual({
      id: 'acr-rgbtable-display',
      version: 1,
      validation: 'spec',
    })
    // Identity is linear, so tetrahedral and trilinear agree everywhere.
    expect(report.verdict).toBe('exact')
    expect(report.labels).not.toContain('interpolation-assumed')
    expect(report.labels).not.toContain('amount-differs-from-strength')
    const bytes = compiled.artifact!.bytes
    expect(compiled.artifact!.mediaType).toBe('application/rdf+xml')
    const again = await compileLook(await ingest(bytes), target, {
      title: 'Studio Fade',
    })
    expect(again.artifact!.bytes).toEqual(bytes)
    expect(again.report!.exact_eligibility).toEqual({ nodes: 'copied' })
  })

  it('keeps the CC0 Camera Raw profile table sample for sample', async () => {
    const source = await readAdobeXmp(neon)
    const compiled = await compileLook(await ingest(neon), target, {
      title: source.name ?? 'Neon',
    })
    expect(compiled.report!.exact_eligibility).toEqual({ nodes: 'copied' })
    const { table } = await readAdobeXmp(compiled.artifact!.bytes)
    expect(table).toMatchObject({
      primaries: source.table.primaries,
      gamma: source.table.gamma,
      divisions: source.table.divisions,
      gamut: 'clip',
    })
    expect(table.samples).toEqual(source.table.samples)
  })

  it('computes a P3-input look in its own table space, close by default', async () => {
    const look = fixture(
      17,
      { ...displaySrgb, inputProfile: 'display-p3-srgb' },
      fade,
    )
    const { report, artifact } = await compileLook(look, target, {
      title: 'P3 Fade',
    })
    expect(artifact).not.toBeNull()
    expect(report!.verdict).toBe('close')
    expect(report!.target.options).toEqual({
      grid: 32,
      table_space: 'p3/srgb',
    })
    expect(report!.exact_eligibility).toEqual({
      nodes: 'resampled',
      source_grid: 17,
      artifact_grid: 32,
    })
    // Amount blends in the P3 table's encoding, not in encoded sRGB.
    expect(report!.labels).toEqual(
      expect.arrayContaining([
        'resampled-17-to-32',
        'amount-differs-from-strength',
      ]),
    )
  })

  it('computes a look with nodes outside the unit range instead of clamping a copy', async () => {
    const look = fixture(17, displaySrgb, (x) => 1.2 * x)
    const { report } = await compileLook(look, target, {
      title: 'Hot',
      acceptApproximate: true,
    })
    expect(report!.exact_eligibility).toEqual({
      nodes: 'resampled',
      source_grid: 17,
      artifact_grid: 32,
    })
  })

  it('copies up to 64 divisions only when the grid option allows it', async () => {
    const options = resolveTargetOptions(target, { grid: '64' })
    const copied = await compileLook(fixture(33), target, {
      title: 'Wide',
      targetOptions: options,
    })
    expect(copied.report!.target.options.grid).toBe(33)
    expect(copied.report!.exact_eligibility).toEqual({ nodes: 'copied' })
    expect(copied.report!.labels).toContain('requires-camera-raw-18.7')
    const limited = await compileLook(fixture(33), target, { title: 'Wide' })
    expect(limited.report!.target.options.grid).toBe(32)
    expect(limited.report!.labels).toContain('resampled-33-to-32')
    expect(limited.report!.labels).not.toContain('requires-camera-raw-18.7')
    const computed = await compileLook(fixture(65), target, {
      title: 'Wider',
      targetOptions: options,
      acceptApproximate: true,
    })
    expect(computed.report!.target.options.grid).toBe(64)
    expect(computed.report!.labels).toContain('resampled-65-to-64')
  })

  it('validates target options against the declaration', () => {
    expect(resolveTargetOptions(target)).toEqual({ grid: 32 })
    expect(() => resolveTargetOptions(target, { grid: '48' })).toThrow(
      TargetOptionError,
    )
    expect(() => resolveTargetOptions(target, { size: 32 })).toThrow(
      TargetOptionError,
    )
    expect(() =>
      resolveTargetOptions(panasonicLumixCube, { grid: 32 }),
    ).toThrow(TargetOptionError)
    expect(resolveTargetOptions(panasonicLumixCube)).toEqual({})
  })

  it('measures a log look under the unverified naive base in the widest table space', async () => {
    const look = fixture(33, vlog, (x) =>
      Math.min(
        1,
        TRANSFER_FUNCTIONS.srgb.encode(TRANSFER_FUNCTIONS['v-log'].decode(x)),
      ),
    )
    const compiled = await compileLook(look, target, { title: 'Log' })
    const report = compiled.report!
    expect(report.pipeline?.model).toEqual({
      id: 'acr-base-naive-v1',
      version: 1,
      validation: 'unverified',
    })
    expect(report.target.options.table_space).toBe('prophoto/gamma18')
    expect(report.encoding).toBeNull()
    expect(report.labels).toEqual(
      expect.arrayContaining([
        'model-unverified',
        'amount-differs-from-strength',
      ]),
    )
    // Highlights above display white are lost by construction.
    expect(report.verdict).toBe('refused')
    expect(compiled).toMatchObject({
      artifact: null,
      refusal: { reason: 'fidelity' },
    })
  })

  it('measures every look role under exactly one model of each target', () => {
    const roles = [
      'display-look',
      'scene-creative',
      'technical-output',
      'combined-look-output',
    ] as const
    for (const { models } of COMPILE_TARGETS)
      for (const role of roles)
        expect(
          models.filter((model) =>
            (model.roles as readonly string[]).includes(role),
          ),
        ).toHaveLength(1)
  })

  it('refuses an HDR-signal input before any work, with its report', async () => {
    const hdr = fixture(17, {
      role: 'technical-output',
      inputGamut: 'rec2020',
      inputTransfer: 'pq',
      inputRange: 'full',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'srgb',
      outputRange: 'full',
    })
    expect(await compileLook(hdr, target, { title: 'HDR' })).toMatchObject({
      artifact: null,
      refusal: { reason: 'unsupported-input' },
      report: { pipeline: null, verdict: 'refused' },
    })
  })

  // The suite runs on Node 26 and the Node 22.12.0 floor; both pin these.
  it.each([
    [
      'a copied',
      displaySrgb,
      17,
      'dda9b1e7ebd34c65c267ca850acf7a156a6a47e5abb5f433f9f8b8e1cff0fac1',
    ],
    [
      'a computed',
      { ...displaySrgb, inputProfile: 'display-p3-srgb' },
      17,
      'a83dc099ce05c7b2f80ca573d59c77a36a24f09dd388c8f8071a37532b7a2e32',
    ],
  ] as const)(
    'writes %s table to the same bytes on every run',
    async (_, contract, size, digest) => {
      const look = fixture(size, contract, fade)
      const first = await compileLook(look, target, {
        title: 'Fade',
        acceptApproximate: true,
      })
      const second = await compileLook(look, target, {
        title: 'Fade',
        acceptApproximate: true,
      })
      expect(second.artifact!.bytes).toEqual(first.artifact!.bytes)
      expect(sha256Hex(first.artifact!.bytes)).toBe(digest)
    },
  )
})

describe('verification by bytes', () => {
  it('selects the target from the bytes and reproduces the accepted report', async () => {
    const look = fixture(33, displaySrgb, fade)
    const compiled = await compileLook(look, target, { title: 'Fade' })
    const prepared = await prepareArtifactVerification(compiled.artifact!.bytes)
    expect(prepared.target).toBe(target)
    expect(prepared.verify(look, compiled.report!).comparison?.status).toBe(
      'match',
    )
  })

  it('refuses a table whose bytes no longer match its MD5', async () => {
    const { artifact } = await compileLook(fixture(17), target, {
      title: 'Studio',
    })
    const xml = new TextDecoder().decode(artifact!.bytes)
    const text = /crs:Table_[\dA-F]{32}="([^"]+)"/.exec(xml)![1]
    const stream = await decodeAdobeTableText(text)
    stream[40] ^= 1
    const tampered = new TextEncoder().encode(
      xml.replace(text, encodeAdobeTableText(stream)),
    )
    await expect(prepareArtifactVerification(tampered)).rejects.toThrow(
      'rgbtable-md5-mismatch',
    )
  })

  it('measures a third-party profile afresh against an explicit look', async () => {
    const look = await ingest(neon)
    const prepared = await prepareArtifactVerification(neon)
    const { report, comparison } = prepared.verify(look)
    expect(comparison).toBeNull()
    expect(report.exact_eligibility).toEqual({ nodes: 'copied' })
  })

  it('names unrecognized bytes and a cube format given to an XMP', async () => {
    await expect(
      prepareArtifactVerification(new TextEncoder().encode('not a look')),
    ).rejects.toMatchObject({ code: 'unrecognized-artifact' })
    await expect(
      prepareArtifactVerification(neon, 'lumix-cube'),
    ).rejects.toBeInstanceOf(ArtifactRecognitionError)
  })

  it('has each registered target recognize only its own artifacts', async () => {
    const cube = await compileLook(
      fixture(17, {
        role: 'technical-output',
        inputProfile: 'panasonic-vgamut-vlog',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      }),
      panasonicLumixCube,
      { title: 'Cube' },
    )
    expect(artifactTarget(cube.artifact!.bytes)).toBe(panasonicLumixCube)
    expect(artifactTarget(neon)).toBe(target)
    for (const candidate of COMPILE_TARGETS)
      expect(compileTargetById(candidate.id)).toBe(candidate)
    expect(compileTargetById('nikon-np3')).toBeUndefined()
  })
})

describe('the profile file name', () => {
  it.each([
    ['Neon Pink & Blue', 'Neon-Pink-Blue.xmp'],
    ['  Café crème  ', 'Cafe-creme.xmp'],
    ['CON', 'CON-look.xmp'],
    ['夜景', 'look-0123abcd.xmp'],
    ['x'.repeat(80), `${'x'.repeat(64)}.xmp`],
  ])('names %j as %s', (title, filename) => {
    expect(cameraRawFilename(title, '0123abcd'.repeat(8))).toBe(filename)
  })
})
