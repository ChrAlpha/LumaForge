import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'

import { panasonicLumixCube } from '@lumaforge/look-compiler'
import {
  createTableLook,
  generateIdentityLUT,
  TRANSFER_FUNCTIONS,
} from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { createCliHarness, identityCube } from '../e2e/fixture'
import {
  LookCompileResultSchema,
  LookVerifyResultSchema,
} from '../schemas/results'
import { createTempDir } from '../test-support/files'

// These commands fit LUMIX tables and measure the decoded artifacts.
vi.setConfig({ testTimeout: 10_000 })

let cwd: string
let cli: ReturnType<typeof createCliHarness>
const target = 'panasonic-lumix-cube'
const output = JSON.stringify({
  role: 'technical-output',
  output_gamut: 'srgb-rec709',
  output_transfer: 'srgb',
  output_range: 'full',
})

beforeEach(async () => {
  cwd = await createTempDir('lmfg-compile-')
  cli = createCliHarness(cwd)
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

it.each([17, 33])(
  'round-trips the native %i³ camera file through CLI compile, verify and ingest',
  async (size) => {
    const { data } = generateIdentityLUT(size)
    const rows = [
      'TITLE "Camera look"',
      '#LUMIXPHOTOSTYLE VLOG',
      `LUT_3D_SIZE ${size}`,
    ]
    const curve = (x: number) =>
      Math.fround(
        Math.max(
          0,
          Math.min(
            1,
            TRANSFER_FUNCTIONS.srgb.encode(
              TRANSFER_FUNCTIONS['v-log'].decode(x),
            ),
          ),
        ),
      )
    for (let i = 0; i < data.length; i += 3)
      rows.push(
        [curve(data[i]), curve(data[i + 1]), curve(data[i + 2])].join(' '),
      )
    await writeFile(join(cwd, 'look.cube'), rows.join('\n'))
    const result = await cli.run(
      'look',
      'ingest',
      'look.cube',
      '--contract-json',
      output,
    )
    const id = result.envelope.result!.look_sha256 as string
    const args = ['look', 'compile', id, '--target', target]
    const card = join(cwd, 'card')
    await mkdir(card)
    await writeFile(join(card, 'cameralo.CUBE'), 'existing LUT')
    expect((await cli.run(...args, '--dry-run')).envelope.schema).toBe(
      'lmfg.dry-run.v1',
    )
    const compiled = await cli.run(...args, '--out', card)
    expect(compiled.envelope.schema).toBe('lmfg.look.compile.v1')
    const { artifact, fidelity, delivery } = LookCompileResultSchema.parse(
      compiled.envelope.result,
    )
    expect(fidelity.verdict).toBe('exact')
    expect(artifact.path).toBe(
      join(
        cwd,
        '.lmfg',
        'looks',
        id,
        'compiled',
        target,
        `${artifact.sha256}.CUBE`,
      ),
    )
    expect(basename(delivery.path!)).toMatch(/^CAME[0-9A-F]{4}\.CUBE$/)
    expect(await readFile(join(card, 'cameralo.CUBE'), 'utf8')).toBe(
      'existing LUT',
    )
    expect(await readFile(delivery.path!)).toEqual(
      await readFile(artifact.path),
    )
    const reingested = await cli.run(
      'look',
      'ingest',
      delivery.path!,
      '--contract-json',
      output,
    )
    expect(reingested.envelope.result!.look_sha256).toBe(id)
    const verified = await cli.run(
      'look',
      'verify',
      '--artifact',
      artifact.path,
    )
    expect(verified.envelope.schema).toBe('lmfg.look.verify.v1')
    expect(
      LookVerifyResultSchema.parse(verified.envelope.result).results[0]
        .comparison?.status,
    ).toBe('match')
    expect(
      (await cli.run('look', 'show', id)).envelope.result!.compiled,
    ).toMatchObject([{ artifact_path: artifact.path, verdict: 'exact' }])
    expect(
      (await cli.run('look', 'verify', '--artifact', delivery.path!)).envelope
        .result!.results,
    ).toMatchObject([{ comparison: { status: 'match' } }])
    await appendFile(artifact.path, '\n')
    expect(
      (await cli.run('look', 'verify', '--artifact', artifact.path)).envelope
        .error,
    ).toMatchObject({
      code: 'verify.mismatch',
      details: { results: [{ comparison: { mismatches: ['artifact'] } }] },
    })
    await writeFile(artifact.path, 'damaged')
    expect(
      (await cli.run('look', 'verify', '--artifact', artifact.path)).envelope
        .error?.code,
    ).toBe('verify.mismatch')
  },
)

it('retains the refusal report, writes approximate bytes on opt-in and advertises the supported model', async () => {
  await writeFile(
    join(cwd, 'display.cube'),
    identityCube([
      'LUMAFORGE_ROLE=display-look',
      'LUMAFORGE_INPUT_PROFILE=display-srgb',
    ]),
  )
  const { record_path } = (await cli.run('look', 'ingest', 'display.cube'))
    .envelope.result!
  const args = ['look', 'compile', record_path as string, '--target', target]
  expect(
    (
      await cli.run(
        'look',
        'compile',
        record_path as string,
        '--target',
        'nikon-np3',
      )
    ).envelope.error?.code,
  ).toBe('compile.target_unsupported')
  expect((await cli.run(...args, '--intensity', 'invalid')).code).toBe(2)
  const denied = await cli.run(...args)
  expect(denied.envelope.error).toMatchObject({
    code: 'compile.approximate_not_accepted',
    details: { verdict: 'approximate' },
  })
  const { report_path } = denied.envelope.error!.details as {
    report_path: string
  }
  expect(await readdir(dirname(report_path))).toEqual([basename(report_path)])
  const accepted = await cli.run(...args, '--accept-approximate')
  expect(accepted.envelope.result).toMatchObject({
    fidelity: { verdict: 'approximate', report_path },
  })
  expect((await cli.run('capabilities')).envelope.result).toMatchObject({
    compile_targets: [
      {
        id: target,
        version: 1,
        delivery: { kind: 'card-root' },
        options: [],
        models: [{ id: 'lumix-vlog-ideal', validation: 'spec' }],
      },
      {
        id: 'adobe-rgbtable-xmp',
        version: 1,
        media_type: 'application/rdf+xml',
        delivery: { kind: 'camera-raw-profiles' },
        options: [{ name: 'grid', values: [32, 64], default: 32 }],
        models: [
          {
            id: 'acr-rgbtable-display',
            validation: 'spec',
            roles: ['display-look'],
            input_classes: ['display-referred'],
          },
          {
            id: 'acr-base-naive-v1',
            validation: 'unverified',
            roles: [
              'scene-creative',
              'technical-output',
              'combined-look-output',
            ],
            input_classes: ['camera-log', 'scene-linear', 'display-referred'],
          },
        ],
      },
    ],
  })
})

it('keeps only the report when the two camera interpolation modes produce a refused verdict', async () => {
  const lines = ['TITLE "Texture"', '#LUMIXPHOTOSTYLE VLOG', 'LUT_3D_SIZE 17']
  for (let i = 0; i < 17 ** 3; i++)
    lines.push(i % 2 ? '0.9 0.9 0.9' : '0.1 0.1 0.1')
  await writeFile(join(cwd, 'texture.cube'), lines.join('\n'))
  const stored = await cli.run(
    'look',
    'ingest',
    'texture.cube',
    '--contract-json',
    output,
  )
  const result = await cli.run(
    'look',
    'compile',
    stored.envelope.result!.look_sha256 as string,
    '--target',
    target,
    '--accept-approximate',
  )
  expect(result.code).toBe(8)
  expect(result.envelope.error).toMatchObject({
    code: 'compile.refused',
    details: { verdict: 'refused' },
  })
  const { report_path } = result.envelope.error!.details as {
    report_path: string
  }
  expect(await readdir(dirname(report_path))).toEqual([basename(report_path)])
  expect(JSON.parse(await readFile(report_path, 'utf8')).labels).toContain(
    'tetrahedral',
  )
})

it('delivers concurrent same-title looks without replacing the other card file', async () => {
  const ids = []
  for (const value of [0.25, 0.75]) {
    const file = `source-${value}.cube`
    await writeFile(
      join(cwd, file),
      `TITLE "Shared"\n#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE 2\n${`${value} ${value} ${value}\n`.repeat(8)}`,
    )
    ids.push(
      (await cli.run('look', 'ingest', file, '--contract-json', output))
        .envelope.result!.look_sha256 as string,
    )
  }
  const results = await Promise.all(
    ids.map((id) =>
      cli.run('look', 'compile', id, '--target', target, '--out', 'card'),
    ),
  )
  const compiles = results.map((result) =>
    LookCompileResultSchema.parse(result.envelope.result),
  )
  expect(new Set(compiles.map((item) => item.artifact.filename)).size).toBe(2)
  for (const item of compiles)
    expect(await readFile(item.delivery.path!)).toEqual(
      await readFile(item.artifact.path),
    )
})

it.each([
  ['SS', 'ß.CUBE', 'identical'],
  ['SS', 'ß.CUBE', 'different'],
  ['S', 'ſ.CUBE', 'different'],
  ['K', 'K.CUBE', 'different'],
  ['SS', 'ss.cube', 'identical'],
  ['SS', 'ss.cube', 'different'],
] as const)(
  'delivers %s while preserving the card entry %s with %s bytes',
  async (stem, entry, content) => {
    const bytes = panasonicLumixCube.encode(generateIdentityLUT(2), stem)
    await writeFile(join(cwd, 'source.cube'), bytes)
    const card = join(cwd, 'card')
    await mkdir(card)
    const existing = join(card, entry)
    const original =
      content === 'identical' ? Buffer.from(bytes) : Buffer.from('other LUT')
    await writeFile(existing, original)
    const [originalEntry] = await readdir(card)
    const before = await stat(existing, { bigint: true })
    const candidate = `${stem}.CUBE`
    const resolvesOnCard = existsSync(join(card, candidate))
    const result = await cli.run(
      'look',
      'compile',
      'source.cube',
      '--contract-json',
      output,
      '--target',
      target,
      '--out',
      card,
    )
    expect(result.code).toBe(0)
    const { artifact, delivery } = LookCompileResultSchema.parse(
      result.envelope.result,
    )
    const asciiMatch =
      originalEntry === candidate || originalEntry === candidate.toLowerCase()
    const reuse = asciiMatch && content === 'identical'
    const filename =
      !reuse && (asciiMatch || resolvesOnCard)
        ? `${stem}${artifact.sha256.slice(0, 4).toUpperCase()}.CUBE`
        : candidate
    const delivered = reuse ? originalEntry : filename
    expect(artifact.filename).toBe(filename)
    expect(delivery.path).toBe(join(card, delivered))
    expect((await readdir(card)).sort()).toEqual(
      [...new Set([originalEntry, delivered])].sort(),
    )
    expect(sha256Hex(await readFile(delivery.path!))).toBe(artifact.sha256)
    expect(await readFile(existing)).toEqual(original)
    expect(await stat(existing, { bigint: true })).toMatchObject({
      ino: before.ino,
      mtimeNs: before.mtimeNs,
    })
    const claims = join(cwd, '.lmfg', 'compiled', target, 'names')
    expect(await readdir(claims)).toEqual([artifact.filename])
    expect(
      await readFile(join(claims, artifact.filename, 'sha256'), 'utf8'),
    ).toBe(`${artifact.sha256}\n`)
  },
)

it.for(['identical', 'different'])(
  'takes a suffix when two ASCII spellings occupy the card name with %s bytes',
  async (content, { skip }) => {
    const bytes = Buffer.from(
      panasonicLumixCube.encode(generateIdentityLUT(2), 'SS'),
    )
    await writeFile(join(cwd, 'source.cube'), bytes)
    const card = join(cwd, 'card')
    await mkdir(card)
    const upper = join(card, 'SS.CUBE')
    const lower = join(card, 'ss.cube')
    await writeFile(upper, bytes)
    if (existsSync(lower))
      return skip('The card cannot hold two ASCII case variants.')
    const other = content === 'identical' ? bytes : Buffer.from('other LUT')
    await writeFile(lower, other)
    const result = await cli.run(
      'look',
      'compile',
      'source.cube',
      '--contract-json',
      output,
      '--target',
      target,
      '--out',
      card,
    )
    expect(result.code).toBe(0)
    const { artifact, delivery } = LookCompileResultSchema.parse(
      result.envelope.result,
    )
    const filename = `SS${artifact.sha256.slice(0, 4).toUpperCase()}.CUBE`
    expect(artifact.filename).toBe(filename)
    expect(delivery.path).toBe(join(card, filename))
    expect((await readdir(card)).sort()).toEqual(
      ['SS.CUBE', 'ss.cube', filename].sort(),
    )
    expect(await readFile(upper)).toEqual(bytes)
    expect(await readFile(lower)).toEqual(other)
    expect(await readFile(delivery.path!)).toEqual(bytes)
    const claims = join(cwd, '.lmfg', 'compiled', target, 'names')
    expect(await readdir(claims)).toEqual([filename])
    expect(await readFile(join(claims, filename, 'sha256'), 'utf8')).toBe(
      `${artifact.sha256}\n`,
    )
  },
)

it('ingests a verified external record or a CUBE path before compiling in the chosen store', async () => {
  const cube = join(cwd, 'external.cube')
  const contractFile = join(cwd, 'contract.json')
  await writeFile(
    cube,
    `TITLE "External"\n#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE 2\n${'0.3 0.4 0.5\n'.repeat(
      8,
    )}`,
  )
  await writeFile(contractFile, output)
  const ingested = (
    await cli.run('look', 'ingest', cube, '--contract', contractFile)
  ).envelope.result!
  const record = ingested.record_path as string
  const id = ingested.look_sha256
  for (const [index, sourceArgs] of [
    [record],
    [cube, '--contract', contractFile],
  ].entries()) {
    const store = join(cwd, `store-${index}`)
    const args = [
      'look',
      'compile',
      ...sourceArgs,
      '--target',
      target,
      '--workspace',
      store,
    ]
    expect((await cli.run(...args, '--dry-run')).code).toBe(0)
    await expect(readdir(store)).rejects.toMatchObject({ code: 'ENOENT' })
    const compiled = LookCompileResultSchema.parse(
      (await cli.run(...args)).envelope.result,
    )
    expect(compiled.look_sha256).toBe(id)
    expect(
      (await cli.run('look', 'list', '--workspace', store)).envelope.result
        ?.looks,
    ).toMatchObject([{ look_sha256: id }])
    expect(
      (
        await cli.run(
          'look',
          'verify',
          '--artifact',
          compiled.artifact.path,
          '--workspace',
          store,
        )
      ).code,
    ).toBe(0)
  }
  const isolated = join(cwd, 'isolated')
  const invalid = () =>
    cli.run(
      'look',
      'compile',
      record,
      '--target',
      target,
      '--workspace',
      isolated,
    )
  const retained = join(dirname(record), 'source.cube')
  await appendFile(retained, '\n')
  expect((await invalid()).envelope.error?.code).toBe('look.identity_mismatch')
  await rm(retained)
  expect((await invalid()).envelope.error?.code).toBe('file.not_found')
  await expect(readdir(isolated)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('preserves every immutable measurement and verifies only accepted reports for identical bytes', async () => {
  const original = createTableLook(generateIdentityLUT(33), {
    role: 'technical-output',
    inputProfile: 'panasonic-vgamut-vlog',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: 'full',
  })
  if (!original.ok) throw new Error(original.issues[0].message)
  const file = 'Alias.cube'
  await writeFile(
    join(cwd, file),
    panasonicLumixCube.encode(
      panasonicLumixCube.fit(original.look, 0, {}),
      'Alias',
    ),
  )
  const id = (await cli.run('look', 'ingest', file, '--contract-json', output))
    .envelope.result!.look_sha256 as string
  const args = ['look', 'compile', id, '--target', target]
  const full = LookCompileResultSchema.parse(
    (await cli.run(...args)).envelope.result,
  )
  expect(full.fidelity.verdict).toBe('close')
  const baseline = await readFile(full.fidelity.report_path)
  const version = await stat(full.fidelity.report_path, { bigint: true })
  const zero = [...args, '--intensity', '0']
  const denied = await cli.run(...zero)
  expect(denied.envelope.error?.code).toBe('compile.approximate_not_accepted')
  const denial = denied.envelope.error!.details as {
    report_sha256: string
    report_path: string
  }
  expect(denial.report_path).not.toBe(full.fidelity.report_path)
  expect(denial.report_path).toContain(denial.report_sha256)
  expect(full.fidelity.report_path).toContain(full.fidelity.report_sha256)
  expect(await readFile(full.fidelity.report_path)).toEqual(baseline)
  expect(sha256Hex(await readFile(full.artifact.path))).toBe(
    full.artifact.sha256,
  )
  const deniedReport = JSON.parse(await readFile(denial.report_path, 'utf8'))
  expect(deniedReport.artifact).toEqual({
    sha256: full.artifact.sha256,
    byte_size: full.artifact.byte_size,
  })
  const verify = async (...flags: string[]) =>
    LookVerifyResultSchema.parse(
      (
        await cli.run(
          'look',
          'verify',
          '--artifact',
          full.artifact.path,
          ...flags,
        )
      ).envelope.result,
    ).results
  expect(await verify()).toMatchObject([
    {
      recorded_report_sha256: full.fidelity.report_sha256,
      report: { reference: { intensity: 1 } },
      comparison: { status: 'match' },
    },
  ])
  expect(await verify('--report', denial.report_path)).toMatchObject([
    {
      recorded_report_sha256: denial.report_sha256,
      report: { reference: { intensity: 0 } },
    },
  ])
  const allowed = LookCompileResultSchema.parse(
    (await cli.run(...zero, '--accept-approximate')).envelope.result,
  )
  expect(allowed.fidelity.report_path).toBe(denial.report_path)
  expect(allowed.artifact.sha256).toBe(full.artifact.sha256)
  const card = join(cwd, 'card')
  await mkdir(card)
  await writeFile(join(card, 'alias.CUBE'), 'another artifact')
  const fits = vi.spyOn(panasonicLumixCube, 'fit')
  const encodes = vi.spyOn(panasonicLumixCube, 'encode')
  const decodes = vi.spyOn(panasonicLumixCube, 'decode')
  const passes = vi.spyOn(panasonicLumixCube, 'renderPipeline')
  try {
    const delivered = LookCompileResultSchema.parse(
      (await cli.run(...args, '--out', card)).envelope.result,
    )
    expect(delivered.fidelity.report_sha256).toBe(full.fidelity.report_sha256)
    expect(delivered.artifact.filename).not.toBe(full.artifact.filename)
    expect(fits).toHaveBeenCalledTimes(1)
    expect(encodes).toHaveBeenCalledTimes(1)
    expect(decodes).toHaveBeenCalledTimes(1)
    expect(passes).toHaveBeenCalledTimes(2)
  } finally {
    vi.restoreAllMocks()
  }
  const after = await stat(full.fidelity.report_path, { bigint: true })
  expect([after.ino, after.mtimeNs]).toEqual([version.ino, version.mtimeNs])
  const both = await verify()
  expect(both.map((r) => r.recorded_report_sha256).sort()).toEqual(
    [full.fidelity.report_sha256, denial.report_sha256].sort(),
  )
  expect(both.every((r) => r.comparison?.status !== 'mismatch')).toBe(true)
  expect(await verify('--report', full.fidelity.report_path)).toHaveLength(1)
  const workspace = join(cwd, 'concurrent')
  const recordPath = (await cli.run('look', 'show', id)).envelope.result!
    .record_path as string
  const fresh = [
    'look',
    'compile',
    recordPath,
    '--target',
    target,
    '--workspace',
    workspace,
  ]
  const races = await Promise.all([
    cli.run(...fresh),
    cli.run(...fresh, '--intensity', '0', '--accept-approximate'),
  ])
  const outputs = races.map((r) =>
    LookCompileResultSchema.parse(r.envelope.result),
  )
  expect(outputs[0].artifact.path).toBe(outputs[1].artifact.path)
  const reproduced = LookVerifyResultSchema.parse(
    (
      await cli.run(
        'look',
        'verify',
        '--artifact',
        outputs[0].artifact.path,
        '--workspace',
        workspace,
      )
    ).envelope.result,
  )
  expect(
    reproduced.results.map((r) => r.recorded_report_sha256).sort(),
  ).toEqual(both.map((r) => r.recorded_report_sha256).sort())
})

it('honors the stored generic format and explicitly verifies fresh untagged LUMIX artifacts', async () => {
  const sony = {
    role: 'technical-output',
    input_profile: 'sony-sgamut3cine-slog3',
    output_gamut: 'srgb-rec709',
    output_transfer: 'srgb',
    output_range: 'full',
  }
  await writeFile(join(cwd, 'sony.cube'), identityCube([]))
  const saved = (
    await cli.run(
      'look',
      'ingest',
      'sony.cube',
      '--contract-json',
      JSON.stringify(sony),
    )
  ).envelope.result!
  const path = saved.record_path as string
  const record = JSON.parse(await readFile(path, 'utf8'))
  const tagged = identityCube([]).replace(
    'LUT_3D_SIZE',
    '#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE',
  )
  await writeFile(join(dirname(path), 'source.cube'), tagged)
  record.provenance.source.sha256 = sha256Hex(new TextEncoder().encode(tagged))
  await writeFile(path, JSON.stringify(record))
  const id = saved.look_sha256 as string
  expect((await cli.run('look', 'show', id)).envelope.result).toMatchObject({
    source: { format: 'cube' },
    contract: { input: { transfer: 's-log3' } },
  })
  const compiled = LookCompileResultSchema.parse(
    (await cli.run('look', 'compile', id, '--target', target)).envelope.result,
  )
  expect(
    (await cli.run('look', 'verify', '--artifact', compiled.artifact.path))
      .code,
  ).toBe(0)
  const text = await readFile(compiled.artifact.path, 'utf8')
  const fresh = 'third-party.cube'
  await writeFile(join(cwd, fresh), text.replace('#LUMIXPHOTOSTYLE VLOG\n', ''))
  const args = ['look', 'verify', '--artifact', fresh, '--look', id]
  expect((await cli.run(...args)).envelope.error?.code).toBe('verify.mismatch')
  const result = LookVerifyResultSchema.parse(
    (await cli.run(...args, '--format', 'lumix-cube')).envelope.result,
  )
  expect(result.results).toMatchObject([
    {
      recorded_report_sha256: null,
      comparison: null,
      report: { look_sha256: id },
    },
  ])
  for (const invalid of [
    `${text.replace('#LUMIXPHOTOSTYLE VLOG\n', '')}#LUMIXPHOTOSTYLE VLOG\n`,
    text.replace('PHOTOSTYLE VLOG', 'PHOTOSTYLE TYPO'),
  ]) {
    const encode = vi.spyOn(panasonicLumixCube, 'encode')
    try {
      encode.mockReturnValueOnce(new TextEncoder().encode(invalid))
      expect(
        (await cli.run('look', 'compile', id, '--target', target)).envelope
          .error,
      ).toMatchObject({
        code: 'look.parse_failed',
        retryable: false,
        details: { issue: 'lumix-photo-style-invalid' },
        suggested_next_actions: ['Repair or replace the .cube file.'],
      })
    } finally {
      encode.mockRestore()
    }
    await writeFile(join(cwd, fresh), invalid)
    expect(
      (await cli.run(...args, '--format', 'lumix-cube')).envelope.error,
    ).toMatchObject({
      retryable: false,
      details: { issue: 'lumix-photo-style-invalid' },
      suggested_next_actions: ['Repair or replace the .cube file.'],
    })
  }
})

it('compiles and measures a filename-derived title containing a reserved directive', async () => {
  const name = 'Film #LUMIXPHOTOSTYLE.cube'
  await writeFile(
    join(cwd, name),
    identityCube([]).replace(/^TITLE[^\n]*\n/m, ''),
  )
  const contract = {
    ...JSON.parse(output),
    input_profile: 'panasonic-vgamut-vlog',
  }
  const compiled = LookCompileResultSchema.parse(
    (
      await cli.run(
        'look',
        'compile',
        name,
        '--contract-json',
        JSON.stringify(contract),
        '--target',
        target,
      )
    ).envelope.result,
  )
  const bytes = await readFile(compiled.artifact.path)
  expect(bytes.toString().split('\n').slice(0, 2)).toEqual([
    'TITLE "Film  LUMIXPHOTOSTYLE"',
    '#LUMIXPHOTOSTYLE VLOG',
  ])
  expect(panasonicLumixCube.decode(bytes).size).toBe(17)
  expect(compiled.fidelity.pipeline?.overall.n).toBe(847)
})

it('opens only reports selected by the verified artifact and the requested look', async () => {
  for (const [name, row] of [
    ['warm', '0.7 0.4 0.2'],
    ['cool', '0.2 0.4 0.7'],
  ]) {
    await writeFile(
      join(cwd, `${name}.cube`),
      `TITLE "Shared"\n#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE 2\n${`${row}\n`.repeat(8)}`,
    )
  }
  const compile = async (name: string, intensity: string) =>
    LookCompileResultSchema.parse(
      (
        await cli.run(
          'look',
          'compile',
          `${name}.cube`,
          '--contract-json',
          output,
          '--target',
          target,
          '--intensity',
          intensity,
          '--accept-approximate',
          '--out',
          'card',
        )
      ).envelope.result,
    )
  const full = await compile('warm', '1')
  const warm = await compile('warm', '0')
  const cool = await compile('cool', '0')
  expect(warm.artifact.sha256).toBe(cool.artifact.sha256)
  expect(warm.look_sha256).not.toBe(cool.look_sha256)
  expect(full.artifact.sha256).not.toBe(warm.artifact.sha256)
  const verify = async (file: typeof full, ...flags: string[]) =>
    (
      await cli.run(
        'look',
        'verify',
        '--artifact',
        file.delivery.path!,
        ...flags,
      )
    ).envelope

  await writeFile(cool.fidelity.report_path, '{')
  expect((await verify(full)).result?.results).toMatchObject([
    { recorded_report_sha256: full.fidelity.report_sha256 },
  ])
  expect(
    (await verify(warm, '--look', warm.look_sha256)).result?.results,
  ).toMatchObject([{ recorded_report_sha256: warm.fidelity.report_sha256 }])
  expect((await verify(warm)).error?.code).toBe('verify.mismatch')
  await writeFile(warm.fidelity.report_path, '{')
  expect(
    (await verify(full, '--look', full.look_sha256)).result?.results,
  ).toMatchObject([{ recorded_report_sha256: full.fidelity.report_sha256 }])
  await writeFile(full.fidelity.report_path, '{}')
  expect((await verify(full, '--look', full.look_sha256)).error?.code).toBe(
    'verify.mismatch',
  )
})

it('binds a delivered basename before looking up even another accepted artifact by its bytes', async () => {
  const contract = JSON.stringify({
    ...JSON.parse(output),
    input_profile: 'panasonic-vgamut-vlog',
  })
  await writeFile(
    join(cwd, 'look.cube'),
    identityCube([]).replace('TITLE "Identity"', 'TITLE "SS"'),
  )
  const source = await cli.run(
    'look',
    'ingest',
    'look.cube',
    '--contract-json',
    contract,
  )
  const args = [
    'look',
    'compile',
    source.envelope.result!.look_sha256 as string,
    '--target',
    target,
    '--out',
    'card',
    '--accept-approximate',
  ]
  const full = LookCompileResultSchema.parse(
    (await cli.run(...args)).envelope.result,
  )
  const half = LookCompileResultSchema.parse(
    (await cli.run(...args, '--intensity', '0.5')).envelope.result,
  )
  expect(full.artifact.filename).toBe('SS.CUBE')
  await writeFile(full.delivery.path!, await readFile(half.artifact.path))
  for (const extra of [[], ['--report', half.fidelity.report_path]]) {
    const rejected = await cli.run(
      'look',
      'verify',
      '--artifact',
      full.delivery.path!,
      ...extra,
    )
    expect(rejected.envelope.error).toMatchObject({
      code: 'verify.mismatch',
      details: {
        filename: full.artifact.filename,
        expected_sha256: full.artifact.sha256,
        actual_sha256: half.artifact.sha256,
      },
    })
  }
  const bytes = await readFile(half.artifact.path)
  const verifyUnassigned = async (name: string) => {
    const path = join(cwd, name)
    await writeFile(path, bytes)
    return LookVerifyResultSchema.parse(
      (await cli.run('look', 'verify', '--artifact', path)).envelope.result,
    )
  }
  const verified = await verifyUnassigned('A.CUBE')
  expect(verified.results[0].recorded_report_sha256).toBe(
    half.fidelity.report_sha256,
  )
  const names = ['outside-the-assigned-names.cube', 'ß.CUBE']
  if (process.platform !== 'win32')
    names.push('CON.CUBE', 'NUL.CUBE', 'AUX.CUBE')
  for (const name of names)
    expect(await verifyUnassigned(name)).toEqual(verified)
})

it('measures the native 33³ artifact afresh against an explicit 25³ reference in either workspace', async () => {
  const records = []
  for (const size of [25, 33]) {
    const table = generateIdentityLUT(size)
    table.data = table.data.map((x) =>
      Math.min(
        1,
        Math.max(
          0,
          TRANSFER_FUNCTIONS.srgb.encode(TRANSFER_FUNCTIONS['v-log'].decode(x)),
        ),
      ),
    )
    const source = join(cwd, `native-${size}.cube`)
    await writeFile(source, panasonicLumixCube.encode(table, `Native ${size}`))
    const saved = (
      await cli.run('look', 'ingest', source, '--contract-json', output)
    ).envelope.result!
    records.push({
      id: saved.look_sha256 as string,
      path: saved.record_path as string,
      compile: LookCompileResultSchema.parse(
        (
          await cli.run(
            'look',
            'compile',
            saved.look_sha256 as string,
            '--target',
            target,
          )
        ).envelope.result,
      ),
    })
  }
  const [reference, native] = records
  const args = [
    'look',
    'verify',
    '--artifact',
    native.compile.artifact.path,
    '--look',
    reference.path,
  ]
  const verify = async (...extra: string[]) =>
    LookVerifyResultSchema.parse(
      (await cli.run(...args, ...extra)).envelope.result,
    )
  const fresh = await verify('--workspace', join(cwd, 'empty'))
  expect(await verify()).toEqual(fresh)
  expect(fresh.results).toMatchObject([
    {
      recorded_report_sha256: null,
      comparison: null,
      report: { verdict: 'close', look_sha256: reference.id },
    },
  ])
  const wrong = await cli.run(
    ...args,
    '--report',
    native.compile.fidelity.report_path,
  )
  expect(wrong.envelope.error).toMatchObject({
    code: 'verify.mismatch',
    details: {
      results: [
        { comparison: { mismatches: expect.arrayContaining(['look_sha256']) } },
      ],
    },
  })
})
