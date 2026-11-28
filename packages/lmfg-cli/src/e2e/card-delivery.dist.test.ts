// @vitest-environment node
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LookCompileResultSchema } from '../schemas/results'
import { createTempDir } from '../test-support/files'
import { workspacePaths } from '../workspace/paths'
import { createCliHarness, identityCube, PACKAGE_DIR } from './fixture'

const exec = promisify(execFile)
const bin = join(PACKAGE_DIR, 'bin', 'lmfg.mjs')
const preload = new URL('./card-barrier.mjs', import.meta.url).href
const target = 'panasonic-lumix-cube'

describe.skipIf(!existsSync(join(PACKAGE_DIR, 'dist', 'index.js')))(
  'compiled card delivery across processes',
  () => {
    let cwd: string
    let root: string
    let args: string[]
    beforeEach(async () => {
      cwd = await createTempDir('lmfg-card-')
      root = join(cwd, 'workspace')
      await writeFile(join(cwd, 'look.cube'), identityCube([]))
      const { envelope } = await createCliHarness(cwd).run(
        'look',
        'ingest',
        'look.cube',
        '--workspace',
        root,
        '--contract-json',
        JSON.stringify({
          role: 'technical-output',
          input_profile: 'panasonic-vgamut-vlog',
          output_gamut: 'srgb-rec709',
          output_transfer: 'srgb',
          output_range: 'full',
        }),
      )
      args = [
        bin,
        'look',
        'compile',
        envelope.result!.look_sha256 as string,
        '--target',
        target,
        '--workspace',
        root,
        '--quiet',
        '--accept-approximate',
      ]
    })
    afterEach(async () => rm(cwd, { recursive: true, force: true }))

    it('claims distinct names at a two-process barrier and delivers each advertised digest', async () => {
      const barrier = join(cwd, 'barrier')
      await mkdir(barrier)
      const strengths = ['1', '0.5']
      const outputs = await Promise.all(
        strengths.map(async (intensity) => {
          const { stdout } = await exec(
            process.execPath,
            ['--import', preload, ...args, '--intensity', intensity],
            { cwd, env: { ...process.env, LMFG_TEST_CARD_BARRIER: barrier } },
          )
          return LookCompileResultSchema.parse(JSON.parse(stdout).result)
        }),
      )
      expect(new Set(outputs.map((r) => r.artifact.filename)).size).toBe(2)
      for (const [i, initial] of outputs.entries()) {
        const { artifact } = initial
        expect(
          (
            await readFile(
              workspacePaths.compiledName(root, target, artifact.filename),
              'utf8',
            )
          ).trim(),
        ).toBe(artifact.sha256)
        const { stdout } = await exec(
          process.execPath,
          [...args, '--intensity', strengths[i], '--out', join(cwd, 'card')],
          { cwd },
        )
        const delivered = LookCompileResultSchema.parse(
          JSON.parse(stdout).result,
        )
        expect(delivered.artifact.filename).toBe(artifact.filename)
        expect(sha256Hex(await readFile(delivered.delivery.path!))).toBe(
          artifact.sha256,
        )
      }
    }, 30000)
  },
)
