import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import {
  generateIdentityLUT,
  TRANSFER_FUNCTIONS,
} from '@lumaforge/luma-color-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { createCliHarness, identityCube } from '../e2e/fixture'
import {
  LookCompileResultSchema,
  LookVerifyResultSchema,
} from '../schemas/results'
import { createTempDir } from '../test-support/files'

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
      LookVerifyResultSchema.parse(verified.envelope.result).comparison?.status,
    ).toBe('match')
    expect(
      (await cli.run('look', 'show', id)).envelope.result!.compiled,
    ).toMatchObject([{ artifact_path: artifact.path, verdict: 'exact' }])
    expect(
      (await cli.run('look', 'verify', '--artifact', delivery.path!)).envelope
        .result!.comparison,
    ).toMatchObject({ status: 'match' })
    await appendFile(artifact.path, '\n')
    expect(
      (await cli.run('look', 'verify', '--artifact', artifact.path)).envelope
        .error,
    ).toMatchObject({
      code: 'verify.mismatch',
      details: { comparison: { mismatches: ['artifact'] } },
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
        model: { id: 'lumix-vlog-ideal', validation: 'spec' },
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

it('ingests a verified external record or a CUBE path before compiling in the chosen store', async () => {
  const cube = join(cwd, 'external.cube')
  const contractFile = join(cwd, 'contract.json')
  await writeFile(
    cube,
    `TITLE "External"\n#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE 2\n${ 
      '0.3 0.4 0.5\n'.repeat(8)}`,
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
    const store = join(cwd, `store-${  index}`)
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
