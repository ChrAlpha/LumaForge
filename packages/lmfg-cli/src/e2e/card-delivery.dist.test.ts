// @vitest-environment node
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

    const cardRun = (env: Record<string, string> = {}) =>
      exec(
        process.execPath,
        ['--import', preload, ...args, '--out', join(cwd, 'card')],
        { cwd, env: { ...process.env, ...env } },
      )
    const waitForFile = (name: string) =>
      vi.waitFor(() => expect(existsSync(join(cwd, name))).toBe(true), {
        timeout: 10000,
        interval: 10,
      })

    it('recovers the claimed name after interruption during a partial card write', async () => {
      const first = cardRun({ LMFG_TEST_CARD_PAUSE: cwd })
      const exited = first.catch(() => null)
      try {
        await waitForFile('partial')
        const card = join(cwd, 'card')
        expect(
          await readFile(await readFile(join(cwd, 'partial'), 'utf8')),
        ).toHaveLength(16)
        expect(
          (await readdir(card)).filter((name) => /\.cube$/i.test(name)),
        ).toEqual([])
        expect(first.child.kill('SIGKILL')).toBe(true)
        expect(await exited).toBeNull()
        // Two retries may both observe the same dead owner.
        const attempts = await Promise.all([cardRun(), cardRun()])
        for (const attempt of attempts) {
          const delivered = LookCompileResultSchema.parse(
            JSON.parse(attempt.stdout).result,
          )
          expect(delivered.artifact.filename).toBe('IDENTITY.CUBE')
          expect(sha256Hex(await readFile(delivered.delivery.path!))).toBe(
            delivered.artifact.sha256,
          )
        }
        expect(await readdir(card)).toEqual(['IDENTITY.CUBE'])
      } finally {
        first.child.kill()
        await exited
      }
    }, 30000)

    it.each(['LMFG_TEST_CARD_PAUSE', 'LMFG_TEST_CARD_PROMOTE'])(
      'takes over another host’s lock while its old writer is parked at %s',
      async (stage) => {
        const first = cardRun({
          [stage]: cwd,
          LMFG_TEST_CARD_HOST: 'other-card-host.invalid',
        })
        const stopped = first.then(
          () => null,
          (error: { stdout: string }) => JSON.parse(error.stdout).error,
        )
        try {
          await waitForFile('partial')
          const card = join(cwd, 'card')
          const slot = join(card, '.lmfg-card-lock')
          const [file] = await readdir(slot)
          expect(
            JSON.parse(await readFile(join(slot, file), 'utf8')),
          ).toMatchObject({
            pid: first.child.pid,
            host: 'other-card-host.invalid',
          })
          const winner = await exec(
            process.execPath,
            [...args, '--intensity', '0.5', '--out', card],
            { cwd },
          )
          const accepted = LookCompileResultSchema.parse(
            JSON.parse(winner.stdout).result,
          )
          await writeFile(join(cwd, 'resume'), '')
          expect(await stopped).toMatchObject({
            code: 'compile.card_busy',
            retryable: true,
          })
          expect(await readdir(card)).toEqual([accepted.artifact.filename])
          expect(sha256Hex(await readFile(accepted.delivery.path!))).toBe(
            accepted.artifact.sha256,
          )
        } finally {
          first.child.kill()
          await stopped
        }
      },
      30000,
    )

    it('waits for the live owner, publishes once and reuses the complete identical file', async () => {
      const first = cardRun({ LMFG_TEST_CARD_PAUSE: cwd })
      const done = first.catch(() => null)
      try {
        await waitForFile('partial')
        const busy = await cardRun().then(
          () => null,
          (error: { stdout: string }) => JSON.parse(error.stdout).error,
        )
        expect(busy).toMatchObject({
          code: 'compile.card_busy',
          retryable: true,
        })
        const second = cardRun({ LMFG_TEST_CARD_WAITER: cwd })
        const secondDone = second.catch(() => null)
        try {
          await waitForFile('waiting')
          expect(existsSync(join(cwd, 'card', 'IDENTITY.CUBE'))).toBe(false)
          await writeFile(join(cwd, 'resume'), '')
          const [a, b] = await Promise.all([first, second])
          const one = LookCompileResultSchema.parse(JSON.parse(a.stdout).result)
          const two = LookCompileResultSchema.parse(JSON.parse(b.stdout).result)
          expect(two.artifact.sha256).toBe(one.artifact.sha256)
          expect(two.delivery.path).toBe(one.delivery.path)
          expect(await readdir(join(cwd, 'card'))).toEqual(['IDENTITY.CUBE'])
          expect(sha256Hex(await readFile(one.delivery.path!))).toBe(
            one.artifact.sha256,
          )
        } finally {
          second.child.kill()
          await secondDone
        }
      } finally {
        first.child.kill()
        await done
      }
    }, 30000)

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
