// Preload only in the child CLI processes exercising card delivery.
import { existsSync, promises as fs, renameSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

if (process.env.LMFG_TEST_CARD_HOST)
  os.hostname = () => process.env.LMFG_TEST_CARD_HOST
if (process.env.LMFG_TEST_CARD_HIDE_BOOT_ID) {
  const readFile = fs.readFile
  fs.readFile = async (path, ...args) => {
    if (path === '/proc/sys/kernel/random/boot_id')
      throw new Error('Boot ID is unavailable in this process.')
    return readFile(path, ...args)
  }
}
const occupantError = process.env.LMFG_TEST_CARD_READ_ERROR
if (occupantError) {
  const occupant = join(process.cwd(), 'card', 'IDENTITY.CUBE')
  const readFile = fs.readFile
  fs.readFile = async (path, ...args) => {
    if (path === occupant) {
      await fs.appendFile(
        join(process.cwd(), 'occupant-reads'),
        `${occupantError}\n`,
      )
      throw Object.assign(
        new Error(`Card file read failed: ${occupantError}`),
        {
          code: occupantError,
        },
      )
    }
    return readFile(path, ...args)
  }
}
async function park(directory, path) {
  // The test polls for `partial` and reads the pending path from it, so the
  // file appears with its content: written aside, then renamed into place
  // (through the sync calls, which no stage here replaces).
  writeFileSync(join(directory, 'partial.tmp'), path)
  renameSync(join(directory, 'partial.tmp'), join(directory, 'partial'))
  const deadline = Date.now() + 12000
  while (!existsSync(join(directory, 'resume'))) {
    if (Date.now() >= deadline)
      throw new Error('Card test did not resume the writer.')
    await delay(10)
  }
}

const barrier = process.env.LMFG_TEST_CARD_BARRIER
const emptyPending = process.env.LMFG_TEST_CARD_PENDING_EMPTY
if (emptyPending) {
  const mkdir = fs.mkdir
  fs.mkdir = async (path, ...args) => {
    const result = await mkdir(path, ...args)
    if (basename(path).startsWith('.lmfg-card-pending-'))
      await park(emptyPending, path)
    return result
  }
}
let reached = false
const rename = fs.rename
fs.rename = async (from, to) => {
  if (process.env.LMFG_TEST_CARD_PENDING && basename(to) === '.lmfg-card-lock')
    await park(process.env.LMFG_TEST_CARD_PENDING, from)
  if (barrier && !reached && basename(dirname(to)) === 'names') {
    reached = true
    await fs.writeFile(join(barrier, String(process.pid)), '')
    const deadline = Date.now() + 10000
    while ((await fs.readdir(barrier)).length < 2) {
      if (Date.now() >= deadline)
        throw new Error('The second compiler did not reach the barrier.')
      await delay(10)
    }
  }
  if (
    process.env.LMFG_TEST_CARD_PROMOTE &&
    /^\.lmfg-card-[\da-f-]{36}\.tmp$/.test(basename(from))
  ) {
    await park(process.env.LMFG_TEST_CARD_PROMOTE, from)
  }
  try {
    return await rename(from, to)
  } catch (error) {
    if (
      process.env.LMFG_TEST_CARD_WAITER &&
      basename(to) === '.lmfg-card-lock'
    ) {
      await fs.writeFile(join(process.env.LMFG_TEST_CARD_WAITER, 'waiting'), '')
    }
    throw error
  }
}
const pause = process.env.LMFG_TEST_CARD_PAUSE
if (pause) {
  const writeFile = fs.writeFile
  fs.writeFile = async (path, data, options) => {
    if (!/^\.lmfg-card-[\da-f-]{36}\.tmp$/.test(basename(path)))
      return writeFile(path, data, options)
    const handle = await fs.open(path, options.flag)
    try {
      await handle.writeFile(data.subarray(0, 16))
      await park(pause, path)
      await handle.writeFile(data.subarray(16))
      if (options.flush) await handle.sync()
    } finally {
      await handle.close()
    }
  }
}
syncBuiltinESMExports()
