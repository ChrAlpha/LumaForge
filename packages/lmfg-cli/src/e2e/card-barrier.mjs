// Preload only in the child CLI processes participating in this filesystem race.
import { existsSync, promises as fs } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

const barrier = process.env.LMFG_TEST_CARD_BARRIER
let reached = false
const rename = fs.rename
fs.rename = async (from, to) => {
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
    if (basename(path) !== '.lmfg-card-delivery.tmp')
      return writeFile(path, data, options)
    const handle = await fs.open(path, options.flag)
    try {
      await handle.writeFile(data.subarray(0, 16))
      await writeFile(join(pause, 'partial'), '')
      const deadline = Date.now() + 12000
      while (!existsSync(join(pause, 'resume'))) {
        if (Date.now() >= deadline)
          throw new Error('Card test did not resume the writer.')
        await delay(10)
      }
      await handle.writeFile(data.subarray(16))
      if (options.flush) await handle.sync()
    } finally {
      await handle.close()
    }
  }
}
syncBuiltinESMExports()
