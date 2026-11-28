import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  lookSourceSha256,
  parseLookRecord,
} from '@lumaforge/render-engine/manifest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createCliHarness, identityCube } from '../e2e/fixture'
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

beforeEach(async () => {
  cwd = await createTempDir('lmfg-looks-')
  cli = createCliHarness(cwd)
  await writeFile(join(cwd, 'original.cube'), cube)
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

describe('workspace looks', () => {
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
      await readFile(workspacePaths.lookSourceFile(root, id), 'utf8'),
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
    expect(await readFile(workspacePaths.lookSourceFile(root, id))).toEqual(
      await readFile(join(cwd, src.filename)),
    )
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
