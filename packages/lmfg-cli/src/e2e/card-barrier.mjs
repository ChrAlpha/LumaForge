// Preload only in the child CLI processes participating in this filesystem race.
import { promises as fs } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

const barrier = process.env.LMFG_TEST_CARD_BARRIER
const rename = fs.rename
fs.rename = async (from, to) => {
  if (/[a-f0-9]{64}\.CUBE$/.test(to)) {
    await fs.writeFile(join(barrier, String(process.pid)), '')
    const deadline = Date.now() + 10000
    while ((await fs.readdir(barrier)).length < 2) {
      if (Date.now() >= deadline)
        throw new Error('The second compiler did not reach the barrier.')
      await delay(10)
    }
  }
  return rename(from, to)
}
syncBuiltinESMExports()
