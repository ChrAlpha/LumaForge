// @vitest-environment node
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { panasonicLumixCube } from '@lumaforge/look-compiler'
import { generateIdentityLUT } from '@lumaforge/luma-color-runtime'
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
  { timeout: 10_000 },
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

    const identityBytes = panasonicLumixCube.encode(
      generateIdentityLUT(17),
      'Identity',
    )

    it.each([
      [5000, 'EACCES'],
      ['same size', 'EACCES'],
      ['same size', 'EPERM'],
    ] as const)(
      'keeps an unreadable occupant (%s, %s) and claims only the suffix',
      async (size, code) => {
        const digest = sha256Hex(identityBytes)
        const filename = `IDEN${digest.slice(0, 4).toUpperCase()}.CUBE`
        const original =
          size === 'same size' ? identityBytes : new Uint8Array(size)
        const card = join(cwd, 'card')
        await mkdir(card)
        const occupant = join(card, 'IDENTITY.CUBE')
        await writeFile(occupant, original)
        const { stdout } = await cardRun({ LMFG_TEST_CARD_READ_ERROR: code })
        const result = LookCompileResultSchema.parse(JSON.parse(stdout).result)
        expect(result.artifact).toMatchObject({ filename, sha256: digest })
        expect(result.delivery.path).toBe(join(card, filename))
        expect(sha256Hex(await readFile(result.delivery.path!))).toBe(digest)
        expect((await readdir(card)).sort()).toEqual(
          [filename, 'IDENTITY.CUBE'].sort(),
        )
        expect((await readFile(occupant)).equals(original)).toBe(true)
        const claims = join(root, 'compiled', target, 'names')
        expect(await readdir(claims)).toEqual([filename])
        expect(await readFile(join(claims, filename, 'sha256'), 'utf8')).toBe(
          `${digest}\n`,
        )
        const reads = join(cwd, 'occupant-reads')
        if (size === 'same size')
          expect(await readFile(reads, 'utf8')).toBe(`${code}\n`)
        else expect(existsSync(reads)).toBe(false)
      },
    )

    it('propagates a device I/O error while comparing a same-size card file', async () => {
      const card = join(cwd, 'card')
      await mkdir(card)
      await writeFile(join(card, 'IDENTITY.CUBE'), identityBytes)
      await expect(
        cardRun({ LMFG_TEST_CARD_READ_ERROR: 'EIO' }),
      ).rejects.toMatchObject({
        stdout: expect.stringContaining('Card file read failed: EIO'),
      })
      expect(await readdir(card)).toEqual(['IDENTITY.CUBE'])
      expect(existsSync(join(root, 'compiled', target, 'names'))).toBe(false)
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

    const foreignHost = 'other-card-host.invalid'
    async function expectBusyOwner(
      slot: string,
      owner: { host: string; pid: number },
      env?: Record<string, string>,
    ) {
      const denied = await cardRun(env).then(
        () => null,
        (error: { stdout: string }) => JSON.parse(error.stdout).error,
      )
      expect(denied).toMatchObject({
        code: 'compile.card_busy',
        retryable: true,
        details: { lock_path: slot, ...owner },
        suggested_next_actions: [
          `After confirming no delivery is running on ${owner.host}, remove the lock directory ${slot} and retry.`,
        ],
      })
    }

    it.each(['LMFG_TEST_CARD_PAUSE', 'LMFG_TEST_CARD_PROMOTE'])(
      'preserves a live foreign writer parked at %s and reports its owner',
      async (stage) => {
        const first = cardRun({
          [stage]: cwd,
          LMFG_TEST_CARD_HOST: foreignHost,
        })
        const finished = first.catch(() => null)
        try {
          await waitForFile('partial')
          const card = join(cwd, 'card')
          const slot = join(card, '.lmfg-card-lock')
          const [file] = await readdir(slot)
          const before = await readFile(join(slot, file))
          const owner = JSON.parse(before.toString())
          const linux =
            process.platform === 'linux'
              ? {
                  boot_id: (
                    await readFile('/proc/sys/kernel/random/boot_id', 'utf8')
                  ).trim(),
                  pid_namespace_inode: (
                    await stat('/proc/self/ns/pid', { bigint: true })
                  ).ino.toString(),
                }
              : {}
          expect(owner).toEqual({
            pid: first.child.pid,
            host: foreignHost,
            ...linux,
          })
          await expectBusyOwner(slot, owner)
          expect(await readFile(join(slot, file))).toEqual(before)
          expect(
            (await readdir(card)).filter((name) => name.endsWith('.CUBE')),
          ).toEqual([])
          await writeFile(join(cwd, 'resume'), '')
          const result = LookCompileResultSchema.parse(
            JSON.parse((await first).stdout).result,
          )
          expect(await readdir(card)).toEqual([result.artifact.filename])
          expect(sha256Hex(await readFile(result.delivery.path!))).toBe(
            result.artifact.sha256,
          )
        } finally {
          first.child.kill()
          await finished
        }
      },
      30000,
    )

    it('keeps a dead foreign owner until the operator removes the named lock directory', async () => {
      const first = cardRun({
        LMFG_TEST_CARD_PAUSE: cwd,
        LMFG_TEST_CARD_HOST: foreignHost,
      })
      const finished = first.catch(() => null)
      try {
        await waitForFile('partial')
        const card = join(cwd, 'card')
        const slot = join(card, '.lmfg-card-lock')
        const [file] = await readdir(slot)
        const owner = JSON.parse(await readFile(join(slot, file), 'utf8'))
        expect(first.child.kill('SIGKILL')).toBe(true)
        expect(await finished).toBeNull()
        await expectBusyOwner(slot, owner)
        expect(await readdir(slot)).toEqual([file])
        expect(
          await readFile(await readFile(join(cwd, 'partial'), 'utf8')),
        ).toHaveLength(16)
        await rm(slot, { recursive: true })
        const result = LookCompileResultSchema.parse(
          JSON.parse((await cardRun()).stdout).result,
        )
        expect(await readdir(card)).toEqual([result.artifact.filename])
        expect(sha256Hex(await readFile(result.delivery.path!))).toBe(
          result.artifact.sha256,
        )
      } finally {
        first.child.kill()
        await finished
      }
    }, 30000)

    it.skipIf(process.platform !== 'linux')(
      'requires a known matching boot and PID namespace before reaping a dead owner',
      async () => {
        const first = cardRun({ LMFG_TEST_CARD_PAUSE: cwd })
        const finished = first.catch(() => null)
        try {
          await waitForFile('partial')
          const card = join(cwd, 'card')
          const slot = join(card, '.lmfg-card-lock')
          const [file] = await readdir(slot)
          const marker = join(slot, file)
          const original = await readFile(marker, 'utf8')
          const owner = JSON.parse(original)
          expect(first.child.kill('SIGKILL')).toBe(true)
          expect(await finished).toBeNull()

          for (const scope of [
            { ...owner, boot_id: randomUUID() },
            {
              ...owner,
              pid_namespace_inode: (
                BigInt(owner.pid_namespace_inode) + 1n
              ).toString(),
            },
            { ...owner, boot_id: null },
          ]) {
            const record = JSON.stringify(scope)
            await writeFile(marker, record)
            await expectBusyOwner(
              slot,
              scope,
              scope.boot_id === null
                ? { LMFG_TEST_CARD_HIDE_BOOT_ID: '1' }
                : {},
            )
            expect(await readFile(marker, 'utf8')).toBe(record)
          }
          await writeFile(marker, original)
          await cardRun()
          expect(await readdir(card)).toEqual(['IDENTITY.CUBE'])
        } finally {
          first.child.kill()
          await finished
        }
      },
      30000,
    )

    it('leaves another contender’s initialized pending directory in place until it publishes', async () => {
      const first = cardRun({
        LMFG_TEST_CARD_PENDING: cwd,
        LMFG_TEST_CARD_HOST: foreignHost,
      })
      const finished = first.catch(() => null)
      try {
        await waitForFile('partial')
        const pending = await readFile(join(cwd, 'partial'), 'utf8')
        const [marker] = await readdir(pending)
        const before = await readFile(join(pending, marker))
        const second = LookCompileResultSchema.parse(
          JSON.parse((await cardRun()).stdout).result,
        )
        expect(await readFile(join(pending, marker))).toEqual(before)
        await writeFile(join(cwd, 'resume'), '')
        const held = LookCompileResultSchema.parse(
          JSON.parse((await first).stdout).result,
        )
        expect(held.delivery.path).toBe(second.delivery.path)
        expect(await readdir(join(cwd, 'card'))).toEqual([
          held.artifact.filename,
        ])
      } finally {
        first.child.kill()
        await finished
      }
    }, 30000)

    it.each(['LMFG_TEST_CARD_PENDING_EMPTY', 'LMFG_TEST_CARD_PENDING'])(
      'recovers a dead pending writer only on its recorded host at %s',
      async (stage) => {
        const first = cardRun({
          [stage]: cwd,
          LMFG_TEST_CARD_HOST: foreignHost,
        })
        const finished = first.catch(() => null)
        try {
          await waitForFile('partial')
          const pending = await readFile(join(cwd, 'partial'), 'utf8')
          const readMarkers = async () =>
            Promise.all(
              (await readdir(pending)).map(async (name) => [
                name,
                await readFile(join(pending, name), 'utf8'),
              ]),
            )
          const before = await readMarkers()
          expect(before).toHaveLength(
            stage === 'LMFG_TEST_CARD_PENDING_EMPTY' ? 0 : 1,
          )

          await cardRun({ LMFG_TEST_CARD_HOST: foreignHost })
          expect(await readMarkers()).toEqual(before)
          expect(first.child.kill('SIGKILL')).toBe(true)
          expect(await finished).toBeNull()

          await cardRun()
          expect(await readMarkers()).toEqual(before)

          const { stdout } = await cardRun({ LMFG_TEST_CARD_HOST: foreignHost })
          const result = LookCompileResultSchema.parse(
            JSON.parse(stdout).result,
          )
          expect(await readdir(join(cwd, 'card'))).toEqual([
            result.artifact.filename,
          ])
        } finally {
          first.child.kill()
          await finished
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
