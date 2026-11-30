import { Buffer } from 'node:buffer'
import {
  mkdir,
  readdir,
  readFile,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { maxLookSourceBytes, writeAdobeXmp } from '@lumaforge/look-compiler'
import {
  fingerprintLook,
  lookSourceSha256,
  parseLookRecord,
} from '@lumaforge/render-engine/manifest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createCliHarness, identityCube } from '../e2e/fixture'
import { loadStoredLook } from '../services/look-store'
import { createTempDir } from '../test-support/files'
import { workspacePaths } from '../workspace/paths'

let cwd: string
let cli: ReturnType<typeof createCliHarness>
const cube = identityCube([
  'LUMAFORGE_ROLE=display-look',
  'LUMAFORGE_INPUT_PROFILE=display-srgb',
  'LUMAFORGE_INPUT_RANGE=unknown',
])
const full = {
  role: 'display-look',
  input_profile: 'display-srgb',
  input_range: 'full',
}
const maxAdobeXmpBytes = maxLookSourceBytes('adobe-xmp')!
const daylightXml = new TextDecoder().decode(
  writeAdobeXmp(
    {
      dimensions: 1,
      divisions: 2,
      primaries: 'p3',
      gamma: 'srgb',
      gamut: 'clip',
      samples: Uint16Array.of(0, 0, 0, 65535, 65535, 65535),
    },
    'Daylight',
    '',
  ),
)

beforeEach(async () => {
  cwd = await createTempDir('lmfg-looks-')
  cli = createCliHarness(cwd)
  await writeFile(join(cwd, 'original.cube'), cube)
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

/** Only a source's kind and format name its stored file. */
const cubeSource = {
  kind: 'file',
  format: 'cube',
  filename: 'look.cube',
  sha256: '0'.repeat(64),
} as const

describe('workspace looks', () => {
  it('detects a Camera Raw packet, stores its format rule and rebuilds its recorded look', async () => {
    const bytes = writeAdobeXmp(
      {
        dimensions: 1,
        divisions: 2,
        primaries: 'adobe-rgb',
        gamma: 'gamma22',
        gamut: 'clip',
        samples: Uint16Array.of(0, 1024, 512, 65535, 61604, 61574),
      },
      'Copper',
      'Film',
    )
    const file = 'payload.bin'
    await writeFile(join(cwd, file), bytes)
    const signal = { gamut: 'adobe-rgb', transfer: 'gamma22', range: 'full' }
    const fields = {
      title: 'Copper',
      contract_source: 'format-rule',
      authored_for: 'adobe-camera-raw',
      base_rendering: 'linear-clip-srgb',
      contract: { role: 'display-look', input: signal, output: signal },
    }
    const inspection = await cli.run('look', 'inspect', file)
    expect(inspection.envelope.result).toMatchObject({
      ...fields,
      format: 'adobe-xmp',
      size: 2,
      valid: true,
    })
    const id = inspection.envelope.result!.look_sha256 as string
    const added = await cli.run('look', 'ingest', file, '--format', 'adobe-xmp')
    expect(added.envelope.result).toMatchObject({
      ...fields,
      look_sha256: id,
      source: { filename: file, format: 'adobe-xmp' },
      renditions: { hdr: 'none' },
    })
    expect((await cli.run('look', 'show', id)).envelope.result).toMatchObject(
      fields,
    )
    const stored = await loadStoredLook(join(cwd, '.lmfg'), id)
    expect(stored.record.look_sha256).toBe(id)
    expect(stored.look.operator.data[4]).toBe(Math.fround(1024 / 65535))
    const override = await cli.run(
      'look',
      'ingest',
      file,
      '--contract-json',
      JSON.stringify({ role: 'scene-creative' }),
    )
    expect(override.envelope.error).toMatchObject({
      code: 'look.contract.invalid',
    })
    const cube = await cli.run('look', 'inspect', file, '--format', 'cube')
    expect(cube.envelope.error).toMatchObject({ code: 'look.parse_failed' })
  })

  it.each([
    ['crs:ConvertToGrayscale="True"', 'crs:ConvertToGrayscale="True"'],
    ['crs:ConvertToGrayscale="False" crs:Foo="test"', 'crs:Foo'],
  ])('refuses %s in the CC0 profile by name', async (setting, refused) => {
    const xml = await readFile(
      new URL(
        '../../../look-compiler/src/testing/neon-pink-and-blue.xmp',
        import.meta.url,
      ),
      'utf8',
    )
    const file = 'changed.xmp'
    await writeFile(
      join(cwd, file),
      xml.replace('crs:ConvertToGrayscale="False"', setting),
    )
    for (const command of ['inspect', 'ingest']) {
      const result = await cli.run('look', command, file)
      expect(result.code).toBe(2)
      expect(result.envelope.error).toMatchObject({
        code: 'look.parse_failed',
        details: { issue: 'unsupported-crs-properties' },
        message: expect.stringContaining(
          `unsupported-crs-properties: ${refused}`,
        ),
      })
    }
  })

  it('refuses resealed XMP records whose transfer or domain an Adobe RGBTable cannot encode', async () => {
    const file = 'print.xmp'
    await writeFile(join(cwd, file), daylightXml)
    const added = await cli.run('look', 'ingest', file)
    expect(added.code).toBe(0)
    const { record } = await loadStoredLook(
      join(cwd, '.lmfg'),
      added.envelope.result!.look_sha256 as string,
    )
    const { contract, operator } = record.identity
    if (operator.kind !== 'table3d')
      throw new Error('Expected a table operator.')
    const changed: {
      identity: typeof record.identity
      path: string
      message: string
    }[] = (['gamma24', 'bt709'] as const).map((transfer) => {
      const signal = { ...contract.input, transfer }
      return {
        identity: {
          ...record.identity,
          contract: { ...contract, input: signal, output: signal },
        },
        path: 'look.identity.contract.input',
        message: `Adobe RGBTable cannot represent display-p3 / ${transfer}.`,
      }
    })
    changed.push({
      identity: {
        ...record.identity,
        operator: { ...operator, domain_max: [2, 2, 2] },
      },
      path: 'look.identity.operator.domain_max',
      message: 'an Adobe RGBTable domain ends at 1 on each channel.',
    })
    for (const { identity, path, message } of changed) {
      const resealed = {
        ...record,
        identity,
        look_sha256: fingerprintLook(identity),
      }
      const issues = [{ path, message }]
      expect(parseLookRecord(resealed)).toEqual({ ok: false, issues })
      const recordFile = `${resealed.look_sha256}.json`
      await writeFile(join(cwd, recordFile), JSON.stringify(resealed))
      const shown = await cli.run('look', 'show', recordFile)
      expect(shown.envelope.error).toMatchObject({
        code: 'look.identity_mismatch',
        details: { issues },
      })
    }
  })

  it('rejects a sparse 2 GiB non-look before reading or hashing the payload', async () => {
    const name = 'non-look.dng'
    await writeFile(join(cwd, name), '')
    await truncate(join(cwd, name), 2 ** 31)
    for (const args of [
      ['inspect'],
      ['ingest'],
      ['inspect', '--format', 'np3'],
    ]) {
      const result = await cli.run('look', ...args, name)
      expect(result.code).toBe(3)
      expect(result.envelope.error?.code).toBe('look.format_unsupported')
    }
    // Unrelated XML is not a Camera Raw packet, even with an XML declaration.
    const svg = join(cwd, 'drawing.svg')
    await writeFile(
      svg,
      '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">',
    )
    await truncate(svg, 2 ** 31)
    expect((await cli.run('look', 'inspect', svg)).envelope.error?.code).toBe(
      'look.format_unsupported',
    )
  })

  it('requires the opening markup within the bounded prefix for extensionless detection', async () => {
    const file = join(cwd, 'payload')
    await writeFile(file, `\uFEFF  \t\r\n${daylightXml}`)
    expect(
      (await cli.run('look', 'inspect', file)).envelope.result?.format,
    ).toBe('adobe-xmp')
    await writeFile(file, ' '.repeat(64 * 1024) + daylightXml)
    expect((await cli.run('look', 'inspect', file)).envelope.error?.code).toBe(
      'look.format_unsupported',
    )
    expect(
      (await cli.run('look', 'inspect', file, '--format', 'adobe-xmp')).code,
    ).toBe(0)
  })

  it.each(['small', 'sparse 2 GiB'])(
    'refuses a %s RDF file unrelated to Camera Raw',
    async (size) => {
      const file = join(cwd, 'notes.rdf')
      await writeFile(
        file,
        `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <rdf:Description><dc:title>Field notes</dc:title></rdf:Description></rdf:RDF>`,
      )
      if (size !== 'small') await truncate(file, 2 ** 31)
      for (const command of ['inspect', 'ingest']) {
        const result = await cli.run('look', command, file)
        expect(result.code).toBe(3)
        expect(result.envelope.error?.code).toBe('look.format_unsupported')
      }
    },
  )

  it('requires the Adobe namespace even with packet instructions and an XMP extension', async () => {
    const file = join(cwd, 'notes.xmp')
    await writeFile(
      file,
      '<?xpacket begin=""?><x:xmpmeta xmlns:x="urn:other"/>',
    )
    const result = await cli.run('look', 'inspect', file)
    expect(result.code).toBe(3)
    expect(result.envelope.error?.code).toBe('look.format_unsupported')
  })

  it('detects a Unicode wrapper prefix in every supported encoding with and without a BOM', async () => {
    const file = join(cwd, 'packet.bin')
    await writeFile(file, daylightXml)
    const original = await cli.run('look', 'inspect', file)
    expect(original.code).toBe(0)
    const hash = original.envelope.result!.look_sha256
    const xml = daylightXml
      .replaceAll('x:xmpmeta', '为:xmpmeta')
      .replace('xmlns:x=', 'xmlns:为=')
    for (const bom of ['', '\uFEFF']) {
      const text = bom + xml
      const utf16 = Buffer.from(text, 'utf16le')
      const points = Array.from(text)
      const utf32 = Buffer.alloc(4 * points.length)
      points.forEach((point, i) =>
        utf32.writeUInt32LE(point.codePointAt(0)!, 4 * i),
      )
      for (const bytes of [
        Buffer.from(text),
        utf16,
        Buffer.from(utf16).swap16(),
        utf32,
        Buffer.from(utf32).swap32(),
      ]) {
        await writeFile(file, bytes)
        for (const command of ['inspect', 'ingest']) {
          const result = await cli.run('look', command, file)
          expect(result.code).toBe(0)
          expect(result.envelope.result?.look_sha256).toBe(hash)
        }
      }
    }
  })

  it('accepts an XMP at the byte limit and refuses a larger packet by size', async () => {
    const file = join(cwd, 'padded.bin')
    await writeFile(file, daylightXml.padEnd(maxAdobeXmpBytes + 1))
    for (const command of ['inspect', 'ingest']) {
      for (const format of [[], ['--format', 'adobe-xmp']]) {
        const result = await cli.run('look', command, file, ...format)
        expect(result.code).toBe(3)
        expect(result.envelope.error).toMatchObject({
          code: 'look.format_unsupported',
          message: expect.stringContaining('size limit'),
          details: { max_bytes: maxAdobeXmpBytes },
        })
      }
    }
    await truncate(file, maxAdobeXmpBytes)
    expect((await cli.run('look', 'inspect', file)).code).toBe(0)
  })

  it('reports unknown input as full at every boundary and keeps the first source on re-ingest', async () => {
    const view = {
      contract: { input: { range: 'full' } },
      assumptions: ['input-range-assumed-full'],
    }
    const inspect = await cli.run('look', 'inspect', 'original.cube')
    expect(inspect.envelope.result).toMatchObject(view)
    const id = inspect.envelope.result!.look_sha256 as string
    const ingest = await cli.run('look', 'ingest', 'original.cube')
    expect(ingest.envelope.result).toMatchObject({
      ...view,
      look_sha256: id,
      source_status: 'stored',
    })
    const alternate = `${cube.replace('TITLE "Identity"', 'TITLE "Alternate"')}\r\n# added comment\r\n`
    await writeFile(join(cwd, 'alternate.cube'), alternate)
    const repeated = await cli.run(
      'look',
      'ingest',
      'alternate.cube',
      '--contract-json',
      JSON.stringify(full),
    )
    expect(repeated.envelope.result).toMatchObject({
      look_sha256: id,
      source_status: 'different-source',
      assumptions: [],
      stored_source_sha256: inspect.envelope.result!.sha256,
    })
    const root = join(cwd, '.lmfg')
    const path = workspacePaths.lookRecordFile(root, id)
    const record = parseLookRecord(JSON.parse(await readFile(path, 'utf8')))
    expect(record.ok && record.record.provenance.assumptions).toEqual(
      view.assumptions,
    )
    expect(record.ok && lookSourceSha256(record.record.provenance.source)).toBe(
      inspect.envelope.result!.sha256,
    )
    expect(
      await readFile(
        workspacePaths.lookSourceFile(root, id, cubeSource),
        'utf8',
      ),
    ).toBe(cube)
    for (const ref of [id, path]) {
      const show = await cli.run('look', 'show', ref)
      expect(show.envelope.result).toMatchObject({
        ...view,
        look_sha256: id,
        title: 'Identity',
        renditions: { hdr: 'none' },
      })
    }
    expect((await cli.run('look', 'list')).envelope.result!.looks).toHaveLength(
      1,
    )
  })

  it('refuses invalid table domains before offering any contract recovery', async () => {
    const file = 'unconfirmed.cube'
    await writeFile(
      join(cwd, file),
      identityCube(['Sony S-Gamut3.Cine S-Log3 to Rec709']).replace(
        'LUT_3D_SIZE 17',
        'DOMAIN_MIN 1 1 1\nLUT_3D_SIZE 17',
      ),
    )
    for (const args of [
      ['inspect', file],
      ['ingest', file],
      ['ingest', file, '--contract-json', JSON.stringify(full)],
    ]) {
      const result = await cli.run('look', ...args)
      expect(result.code).toBe(2)
      expect(result.envelope.error).toMatchObject({
        code: 'look.parse_failed',
        retryable: false,
        message: expect.stringMatching(/domain/i),
        suggested_next_actions: [expect.stringMatching(/repair or replace/i)],
      })
    }
    expect((await cli.run('look', 'list')).envelope.result).toEqual({
      looks: [],
    })
  })

  it.each(['missing', 'damaged'])(
    'repairs a %s retained source only with the recorded bytes',
    async (condition) => {
      const ingest = () => cli.run('look', 'ingest', 'original.cube')
      const first = (await ingest()).envelope.result!
      const root = join(cwd, '.lmfg')
      const id = first.look_sha256 as string
      const recordPath = workspacePaths.lookRecordFile(root, id)
      const sourcePath = workspacePaths.lookSourceFile(root, id, cubeSource)
      // A portable record can have its own formatting and artifacts beside it.
      const originalRecord = `${await readFile(recordPath, 'utf8')}\n`
      await writeFile(recordPath, originalRecord)
      const artifact = join(
        workspacePaths.look(root, id),
        'compiled',
        'camera',
        'look.cube',
      )
      await mkdir(dirname(artifact), { recursive: true })
      await writeFile(artifact, 'existing artifact')
      const damaged = 'incomplete source'
      if (condition === 'missing') await rm(sourcePath)
      else await writeFile(sourcePath, damaged)
      await writeFile(
        join(cwd, 'variant.cube'),
        `${cube}\n# same look, different source`,
      )
      expect(
        (await cli.run('look', 'ingest', 'variant.cube')).envelope.result,
      ).toMatchObject({
        source_status: 'different-source',
        stored_source_sha256: first.stored_source_sha256,
      })
      if (condition === 'missing')
        await expect(readFile(sourcePath)).rejects.toMatchObject({
          code: 'ENOENT',
        })
      else expect(await readFile(sourcePath, 'utf8')).toBe(damaged)

      expect((await ingest()).envelope.result).toMatchObject({
        source_status: 'repaired',
        look_sha256: id,
      })
      expect(await readFile(sourcePath, 'utf8')).toBe(cube)
      expect((await ingest()).envelope.result).toMatchObject({
        source_status: 'same-source',
      })
      expect(await readFile(recordPath, 'utf8')).toBe(originalRecord)
      expect(await readFile(artifact, 'utf8')).toBe('existing artifact')
    },
  )

  it('publishes one intact record/source pair under concurrent ingest', async () => {
    await writeFile(join(cwd, 'other.cube'), `${cube}\n# another origin`)
    const runs = await Promise.all(
      ['original.cube', 'other.cube', 'original.cube', 'other.cube'].map(
        (file) => cli.run('look', 'ingest', file),
      ),
    )
    expect(runs.map((r) => r.code)).toEqual([0, 0, 0, 0])
    const results = runs.map((r) => r.envelope.result!)
    expect(results.filter((r) => r.source_status === 'stored')).toHaveLength(1)
    const id = results[0].look_sha256 as string
    const root = join(cwd, '.lmfg')
    expect(await readdir(workspacePaths.looks(root))).toEqual([id])
    const winner = results.find((r) => r.source_status === 'stored')!
    const src = winner.source as { filename: string }
    expect(
      await readFile(workspacePaths.lookSourceFile(root, id, cubeSource)),
    ).toEqual(await readFile(join(cwd, src.filename)))
  })

  it('returns candidates on exit 4 and creates no look for unconfirmed or unsupported files', async () => {
    await writeFile(
      join(cwd, 'mystery.cube'),
      identityCube(['Sony S-Gamut3.Cine S-Log3 to Rec709']),
    )
    const result = await cli.run('look', 'ingest', 'mystery.cube')
    expect(result.code).toBe(4)
    expect(result.envelope.error).toMatchObject({
      code: 'look.contract.incomplete',
      details: {
        candidates: expect.arrayContaining([
          expect.objectContaining({ input_profile: 'sony-sgamut3cine-slog3' }),
        ]),
      },
    })
    expect((await cli.run('look', 'ingest', 'camera.np3')).code).toBe(3)
    expect(
      (await cli.run('look', 'ingest', 'original.cube', '--dry-run')).code,
    ).toBe(0)
    expect((await cli.run('look', 'list')).envelope.result).toEqual({
      looks: [],
    })
  })
})

describe('recipe looks', () => {
  const recipe = {
    schema: 'lumaforge.recipe.v1',
    title: 'Warm',
    size: 9,
    control_points: [
      { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] },
      { source: [0.2, 0.4, 0.7], target: [0.16, 0.42, 0.74] },
    ],
  }
  const recipeSource = {
    kind: 'file',
    format: 'recipe',
    filename: 'warm.json',
    sha256: '0'.repeat(64),
  } as const

  it('stores a recipe once, rebuilds it from its source and refuses a changed source', async () => {
    const text = JSON.stringify(recipe, null, 2)
    await writeFile(join(cwd, 'warm.json'), text)
    await writeFile(join(cwd, 'copy.json'), JSON.stringify(recipe))
    const inspection = await cli.run('look', 'inspect', 'warm.json')
    expect(inspection.envelope.result).toMatchObject({
      format: 'recipe',
      contract_source: 'format-rule',
      title: 'Warm',
      size: 9,
      valid: true,
    })
    const id = inspection.envelope.result!.look_sha256 as string
    const added = await cli.run('look', 'ingest', 'warm.json')
    expect(added.envelope.result).toMatchObject({
      look_sha256: id,
      source: { kind: 'file', format: 'recipe', filename: 'warm.json' },
      source_status: 'stored',
      renditions: { hdr: 'none' },
    })
    expect(
      (await cli.run('look', 'ingest', 'warm.json')).envelope.result,
    ).toMatchObject({ look_sha256: id, source_status: 'same-source' })
    const copied = await cli.run('look', 'ingest', 'copy.json')
    expect(copied.envelope.result).toMatchObject({
      look_sha256: id,
      source_status: 'different-source',
    })
    expect((await cli.run('look', 'show', id)).envelope.result).toMatchObject({
      title: 'Warm',
      operator: {
        kind: 'recipe-rbf',
        operator_version: 1,
        size: 9,
        params: { control_points: recipe.control_points },
      },
    })
    expect((await cli.run('look', 'list')).envelope.result!.looks).toHaveLength(
      1,
    )
    const root = join(cwd, '.lmfg')
    expect((await loadStoredLook(root, id)).record.look_sha256).toBe(id)
    const source = workspacePaths.lookSourceFile(root, id, recipeSource)
    expect(source).toBe(
      join(dirname(workspacePaths.lookRecordFile(root, id)), 'source.json'),
    )
    expect(await readFile(source, 'utf8')).toBe(text)
    await writeFile(source, JSON.stringify({ ...recipe, size: 17 }))
    await expect(loadStoredLook(root, id)).rejects.toMatchObject({
      code: 'look.identity_mismatch',
    })
  })

  it('compiles a recipe path as ingest reads it, and a look record path as a record', async () => {
    // A BOM, as Windows PowerShell 5.1 writes UTF-8, is read as ingest reads it.
    await writeFile(join(cwd, 'warm.json'), `\uFEFF${JSON.stringify(recipe)}`)
    const compile = (path: string) =>
      cli.run('look', 'compile', path, '--target', 'adobe-rgbtable-xmp')
    const compiled = await compile('warm.json')
    expect(compiled.code, compiled.stdout).toBe(0)
    const id = compiled.envelope.result!.look_sha256 as string
    expect((await cli.run('look', 'show', id)).envelope.result).toMatchObject({
      source: { format: 'recipe', filename: 'warm.json' },
      operator: { kind: 'recipe-rbf' },
    })
    const record = workspacePaths.lookRecordFile(join(cwd, '.lmfg'), id)
    expect((await compile(record)).envelope.result).toMatchObject({
      look_sha256: id,
    })
    expect(
      (await cli.run('look', 'ingest', record)).envelope.error,
    ).toMatchObject({
      code: 'look.format_unsupported',
      suggested_next_actions: [
        expect.stringContaining('lmfg look show'),
        expect.stringContaining('lmfg look compile'),
      ],
    })
    const { schema: _schema, ...schemaless } = recipe
    await writeFile(join(cwd, 'schemaless.json'), JSON.stringify(schemaless))
    expect((await compile('schemaless.json')).envelope.error).toMatchObject({
      code: 'look.parse_failed',
      details: { issues: [expect.stringMatching(/^schema: /)] },
    })
    await writeFile(join(cwd, 'warm.recipe'), JSON.stringify(recipe))
    expect((await compile('warm.recipe')).envelope.error).toMatchObject({
      code: 'look.format_unsupported',
    })
  }, 60_000)

  it('refuses a malformed recipe and a contract that changes it', async () => {
    await writeFile(
      join(cwd, 'bad.json'),
      JSON.stringify({ ...recipe, control_points: [{ source: [0, 0, 0] }] }),
    )
    const bad = await cli.run('look', 'ingest', 'bad.json')
    expect(bad.code).toBe(2)
    expect(bad.envelope.error).toMatchObject({
      code: 'look.parse_failed',
      details: {
        issues: [
          'control_points.0.target: must be three finite numbers within [0, 1].',
        ],
      },
    })
    await writeFile(join(cwd, 'warm.json'), JSON.stringify(recipe))
    const changed = await cli.run(
      'look',
      'ingest',
      'warm.json',
      '--contract-json',
      JSON.stringify({ role: 'scene-creative', input_profile: 'display-srgb' }),
    )
    expect(changed.envelope.error).toMatchObject({
      code: 'look.contract.invalid',
    })
    expect((await cli.run('look', 'list')).envelope.result!.looks).toEqual([])
  })
})

describe('lUMIX file contracts', () => {
  const output = {
    role: 'combined-look-output',
    output_gamut: 'srgb-rec709',
    output_transfer: 'srgb',
    output_range: 'full',
  }
  it('keeps generic Sony candidates and applies the untagged SDR rule only in the declared format', async () => {
    const file = 'Sony S-Gamut3.Cine S-Log3 to Rec709.cube'
    await writeFile(join(cwd, file), identityCube([]))
    const generic = await cli.run('look', 'inspect', file)
    expect(generic.envelope.result).toMatchObject({
      format: 'cube',
      candidates: expect.arrayContaining([
        expect.objectContaining({ input_profile: 'sony-sgamut3cine-slog3' }),
      ]),
    })
    const lumix = await cli.run(
      'look',
      'inspect',
      file,
      '--format',
      'lumix-cube',
    )
    expect(lumix.envelope.result).toMatchObject({
      format: 'lumix-cube',
      contract_source: 'format-rule',
      look_sha256: null,
      candidates: [
        {
          input_gamut: 'v-gamut',
          input_transfer: 'v-log',
          input_range: 'full',
        },
      ],
    })
    expect(
      (await cli.run('look', 'ingest', file, '--format', 'lumix-cube')).code,
    ).toBe(4)
    const ingested = await cli.run(
      'look',
      'ingest',
      file,
      '--format',
      'lumix-cube',
      '--contract-json',
      JSON.stringify(output),
    )
    expect(ingested.envelope.result).toMatchObject({
      contract_source: 'format-rule',
      source: { format: 'lumix-cube' },
      contract: {
        input: { gamut: 'v-gamut', transfer: 'v-log', range: 'full' },
      },
    })
  })
  it('honors the tag even under --format cube and requires a display contract for a rendered Photo Style', async () => {
    const file = 'styled.cube'
    const tagged = (tag: string) =>
      `TITLE "Style"\n#LUMIXPHOTOSTYLE ${tag}\nLUT_3D_SIZE 2\n${'0 0 0\n'.repeat(8)}`
    await writeFile(join(cwd, file), tagged('VLOG'))
    expect(
      (
        await cli.run(
          'look',
          'ingest',
          file,
          '--format',
          'cube',
          '--contract-json',
          JSON.stringify(output),
        )
      ).envelope.result,
    ).toMatchObject({
      source: { format: 'lumix-cube' },
      contract_source: 'format-rule',
      operator: { size: 2 },
    })
    await writeFile(join(cwd, file), tagged('STD'))
    expect((await cli.run('look', 'ingest', file)).code).toBe(4)
    expect(
      (
        await cli.run(
          'look',
          'ingest',
          file,
          '--contract-json',
          JSON.stringify({ ...output, input_profile: 'panasonic-vgamut-vlog' }),
        )
      ).code,
    ).toBe(4)
    const confirmed = await cli.run(
      'look',
      'ingest',
      file,
      '--contract-json',
      JSON.stringify(full),
    )
    expect(confirmed.envelope.result).toMatchObject({
      source: { format: 'lumix-cube' },
      authored_for: 'panasonic-photo-style',
      contract_source: 'user',
    })
    const shown = await cli.run(
      'look',
      'show',
      confirmed.envelope.result!.look_sha256 as string,
    )
    expect(shown.envelope.result).toMatchObject({
      authored_for: 'panasonic-photo-style',
    })
  })
})

it.each(['misplaced', 'unlisted'])(
  'returns a non-retryable parse issue on %s Photo Style metadata',
  async (variant) => {
    const header = 'TITLE "Camera"\n'
    const table = `LUT_3D_SIZE 2\n${'0 0 0\n'.repeat(8)}`
    const file = 'bad-header.cube'
    await writeFile(
      join(cwd, file),
      header +
        (variant === 'misplaced'
          ? `${table}#LUMIXPHOTOSTYLE STD`
          : `#LUMIXPHOTOSTYLE BAD\n${table}`),
    )
    for (const verb of ['inspect', 'ingest']) {
      const result = await cli.run('look', verb, file)
      expect(result.envelope.error).toMatchObject({
        code: 'look.parse_failed',
        retryable: false,
        details: { issue: 'lumix-photo-style-invalid' },
        suggested_next_actions: ['Repair or replace the .cube file.'],
      })
    }
  },
)
