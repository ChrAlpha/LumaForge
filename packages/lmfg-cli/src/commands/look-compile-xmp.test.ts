import {
  copyFile,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { readAdobeXmp, writeAdobeXmp } from '@lumaforge/look-compiler'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { createCliHarness } from '../e2e/fixture'
import {
  CapabilitiesResultSchema,
  LookCompileResultSchema,
  LookShowResultSchema,
  LookVerifyResultSchema,
} from '../schemas/results'
import { createTempDir } from '../test-support/files'

// These commands fit and measure Camera Raw tables.
vi.setConfig({ testTimeout: 20_000 })

let cwd: string
let cli: ReturnType<typeof createCliHarness>
const target = 'adobe-rgbtable-xmp'
const neon = new URL(
  '../../../look-compiler/src/testing/neon-pink-and-blue.xmp',
  import.meta.url,
)

/** A gentle 17-division sRGB display grade: blacks lifted by `lift`. */
function studioProfile(title: string, lift: number) {
  const n = 17
  const samples = new Uint16Array(n ** 3 * 3)
  const code = (i: number) =>
    Math.round((lift + (1 - lift) * (i / (n - 1)) ** 1.05) * 65535)
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++)
        samples.set([code(r), code(g), code(b)], 3 * ((b * n + g) * n + r))
  return writeAdobeXmp(
    {
      dimensions: 3,
      divisions: n,
      primaries: 'srgb',
      gamma: 'srgb',
      gamut: 'clip',
      samples,
    },
    title,
    'Studio',
  )
}

async function compile(...args: string[]) {
  return cli.run('look', 'compile', ...args, '--target', target)
}

beforeEach(async () => {
  cwd = await createTempDir('lmfg-compile-xmp-')
  cli = createCliHarness(cwd)
  await copyFile(neon, join(cwd, 'neon.xmp'))
  await writeFile(join(cwd, 'soft.xmp'), studioProfile('Studio', 0.05))
  await writeFile(join(cwd, 'softer.xmp'), studioProfile('Studio', 0.1))
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

it('compiles a Camera Raw profile path, keeps its table and stores its source as XMP', async () => {
  const { envelope, code } = await compile('neon.xmp')
  expect(code).toBe(0)
  const result = LookCompileResultSchema.parse(envelope.result)
  const source = await readAdobeXmp(await readFile(join(cwd, 'neon.xmp')))
  expect(result.artifact).toMatchObject({
    media_type: 'application/rdf+xml',
    filename: 'Neon-Pink-and-Blue.xmp',
  })
  expect(result.artifact.path.endsWith(`${result.artifact.sha256}.xmp`)).toBe(
    true,
  )
  expect(result.delivery).toMatchObject({
    kind: 'camera-raw-profiles',
    path: null,
  })
  expect(result.target.options).toEqual({
    grid: source.table.divisions,
    table_space: `${source.table.primaries}/${source.table.gamma}`,
  })
  expect(result.fidelity.pipeline?.model.id).toBe('acr-rgbtable-display')
  const compiled = await readAdobeXmp(await readFile(result.artifact.path))
  expect(compiled.table.samples).toEqual(source.table.samples)
  const show = LookShowResultSchema.parse(
    (await cli.run('look', 'show', result.look_sha256)).envelope.result,
  )
  expect(await readdir(dirname(show.record_path))).toContain('source.xmp')
})

it('lists one look compiled for a camera and for Camera Raw', async () => {
  const xmp = LookCompileResultSchema.parse(
    (await compile('soft.xmp')).envelope.result,
  )
  const cube = await cli.run(
    'look',
    'compile',
    xmp.look_sha256,
    '--target',
    'panasonic-lumix-cube',
    '--accept-approximate',
  )
  expect(cube.code).toBe(0)
  const show = LookShowResultSchema.parse(
    (await cli.run('look', 'show', xmp.look_sha256)).envelope.result,
  )
  expect(show.compiled!.map((entry) => entry.target).sort()).toEqual([
    'adobe-rgbtable-xmp',
    'panasonic-lumix-cube',
  ])
  const list = (await cli.run('look', 'list')).envelope.result as {
    looks: { look_sha256: string; compiled?: { target: string }[] }[]
  }
  expect(
    list.looks
      .find(({ look_sha256 }) => look_sha256 === xmp.look_sha256)!
      .compiled!.map((entry) => entry.target)
      .sort(),
  ).toEqual(['adobe-rgbtable-xmp', 'panasonic-lumix-cube'])
})

it('delivers a profile to --out, creating the folder, and never replaces a different file', async () => {
  const out = join(cwd, 'Settings')
  const first = LookCompileResultSchema.parse(
    (await compile('soft.xmp', '--out', 'Settings')).envelope.result,
  )
  const delivered = join(out, 'Studio.xmp')
  expect(first.delivery.path).toBe(delivered)
  const bytes = await readFile(first.artifact.path)
  expect(await readFile(delivered)).toEqual(bytes)
  const { ino } = await stat(delivered)
  const again = LookCompileResultSchema.parse(
    (await compile('soft.xmp', '--out', 'Settings')).envelope.result,
  )
  expect(again.delivery.path).toBe(delivered)
  expect((await stat(delivered)).ino).toBe(ino)
  const conflict = await compile('softer.xmp', '--out', 'Settings')
  expect(conflict.code).toBe(8)
  expect(conflict.envelope.error).toMatchObject({
    code: 'compile.out_conflict',
    details: {
      path: delivered,
      report_path: expect.any(String),
      report_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  })
  expect(await readFile(delivered)).toEqual(bytes)
  expect(await readdir(out)).toEqual(['Studio.xmp'])
})

it('verifies a compiled profile by its bytes, wherever it was copied', async () => {
  const result = LookCompileResultSchema.parse(
    (await compile('soft.xmp')).envelope.result,
  )
  const copy = join(cwd, 'copied.xmp')
  await copyFile(result.artifact.path, copy)
  for (const path of [result.artifact.path, copy]) {
    const verified = await cli.run('look', 'verify', '--artifact', path)
    expect(
      LookVerifyResultSchema.parse(verified.envelope.result).results,
    ).toMatchObject([{ comparison: { status: 'match' } }])
  }
  // One base85 character changes the table under its recorded MD5.
  const xml = await readFile(copy, 'utf8')
  const text = /crs:Table_[\dA-F]{32}="([^"]+)"/.exec(xml)![1]
  const at = text.length >> 1
  const changed = text[at] === '0' ? '1' : '0'
  await writeFile(
    copy,
    xml.replace(text, text.slice(0, at) + changed + text.slice(at + 1)),
  )
  const tampered = await cli.run('look', 'verify', '--artifact', copy)
  expect(tampered.envelope.error).toMatchObject({
    code: 'verify.mismatch',
    details: { issue: expect.any(String) },
    suggested_next_actions: ['Repair or replace the .xmp file.'],
  })
})

it('measures a third-party profile afresh and names what it cannot verify', async () => {
  const ingested = await cli.run('look', 'ingest', 'neon.xmp')
  const id = (ingested.envelope.result as { look_sha256: string }).look_sha256
  const fresh = await cli.run(
    'look',
    'verify',
    '--artifact',
    'neon.xmp',
    '--look',
    id,
  )
  expect(
    LookVerifyResultSchema.parse(fresh.envelope.result).results,
  ).toMatchObject([{ recorded_report_sha256: null, comparison: null }])
  await writeFile(join(cwd, 'notes.txt'), 'not a look')
  const unknown = await cli.run('look', 'verify', '--artifact', 'notes.txt')
  expect(unknown.code).toBe(3)
  expect(unknown.envelope.error?.code).toBe('look.format_unsupported')
  const format = await cli.run(
    'look',
    'verify',
    '--artifact',
    'neon.xmp',
    '--look',
    id,
    '--format',
    'lumix-cube',
  )
  expect(format.envelope.error?.code).toBe('args.invalid')
})

it('takes the grid option as a validated target option', async () => {
  for (const args of [
    ['--target-option', 'grid=48'],
    ['--target-option', 'grid'],
    ['--target-option', 'grid=32', '--target-option', 'grid=64'],
  ]) {
    const refused = await compile('soft.xmp', ...args)
    expect(refused.envelope.error?.code).toBe('args.invalid')
  }
  const lumix = await cli.run(
    'look',
    'compile',
    'soft.xmp',
    '--target',
    'panasonic-lumix-cube',
    '--target-option',
    'grid=32',
  )
  expect(lumix.envelope.error?.code).toBe('args.invalid')
  const wide = LookCompileResultSchema.parse(
    (await compile('soft.xmp', '--target-option', 'grid=64')).envelope.result,
  )
  expect(wide.target.options.grid).toBe(17)
  const capabilities = CapabilitiesResultSchema.parse(
    (await cli.run('capabilities')).envelope.result,
  )
  expect(
    capabilities.compile_targets.find(({ id }) => id === target)?.options,
  ).toEqual([
    expect.objectContaining({ name: 'grid', values: [32, 64], default: 32 }),
  ])
})
