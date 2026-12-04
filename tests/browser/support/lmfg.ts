import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { expect } from '@playwright/test'

const LMFG_BIN = fileURLToPath(
  new URL('../../../packages/lmfg-cli/bin/lmfg.mjs', import.meta.url),
)
const LMFG_DIST = fileURLToPath(
  new URL('../../../packages/lmfg-cli/dist/index.js', import.meta.url),
)
/** The sources `pnpm cli:build` builds into the lmfg the specs run. */
const LMFG_SOURCES = [
  'lmfg-cli',
  'look-compiler',
  'render-engine',
  'luma-color-runtime',
  'luma-raw-runtime',
  'luma-jpeg-runtime',
].map((name) =>
  fileURLToPath(new URL(`../../../packages/${name}/src`, import.meta.url)),
)
const execFileAsync = promisify(execFile)

/** The newest source file `pnpm cli:build` builds lmfg from. */
async function newestLmfgSource() {
  let newest = { path: '', mtimeMs: 0 }
  for (const root of LMFG_SOURCES) {
    for (const entry of await readdir(root, { recursive: true })) {
      if (!/\.ts$/.test(entry) || /\.test\.ts$/.test(entry)) continue
      const path = join(root, entry)
      const { mtimeMs } = await stat(path)
      if (mtimeMs > newest.mtimeMs) newest = { path, mtimeMs }
    }
  }
  return newest
}

/**
 * The built `lmfg`. A run on a stale build would answer for code the page
 * no longer runs, so a build older than any of its sources fails the spec.
 */
export async function requireBuiltLmfg() {
  expect(
    existsSync(LMFG_DIST),
    'The lmfg CLI is not built. Run pnpm cli:build before this browser validation.',
  ).toBe(true)
  const built = (await stat(LMFG_DIST)).mtimeMs
  const newest = await newestLmfgSource()
  expect(
    newest.mtimeMs,
    `The lmfg CLI build is older than ${newest.path}. Run pnpm cli:build before this browser validation.`,
  ).toBeLessThanOrEqual(built)
}

export type LmfgEnvelope<Result> =
  | { ok: true; result: Result }
  | {
      ok: false
      error: {
        code: string
        message: string
        details?: Record<string, unknown>
      }
    }

/**
 * Run the built `lmfg` quietly in `workspace` and read its envelope, an
 * error envelope included (lmfg exits non-zero with one).
 */
export async function runLmfg<Result>(
  workspace: string,
  args: readonly string[],
): Promise<LmfgEnvelope<Result>> {
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(
      process.execPath,
      [LMFG_BIN, '--workspace', workspace, '--quiet', ...args],
      { maxBuffer: 64 * 1024 * 1024 },
    ))
  } catch (error) {
    stdout = (error as { stdout?: string }).stdout ?? ''
    if (!stdout) throw error
  }
  return JSON.parse(stdout) as LmfgEnvelope<Result>
}

/** Run the built `lmfg` and answer its result; an error envelope fails. */
export async function lmfgResult<Result>(
  workspace: string,
  args: readonly string[],
): Promise<Result> {
  const envelope = await runLmfg<Result>(workspace, args)
  if (!envelope.ok)
    throw new Error(
      `lmfg ${args.join(' ')}: ${envelope.error.code}: ${envelope.error.message}`,
    )
  return envelope.result
}
