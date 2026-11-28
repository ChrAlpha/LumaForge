import { createHash, randomUUID } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

import { LmfgError } from '../protocol/errors'
import { ensureDir } from '../workspace/atomic-fs'

const host = hostname()
const hostId = createHash('sha256').update(host).digest('hex')
const pendingPrefix = `.lmfg-card-pending-${hostId}-`
const contention = new Set(['EEXIST', 'ENOTEMPTY', 'EBUSY', 'EACCES', 'EPERM'])
const waitMs = 2000

function errno(error: unknown) {
  return (error as NodeJS.ErrnoException).code
}

function processIsGone(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return errno(error) === 'ESRCH'
  }
}

// The file identifies a single acquisition. Two waiters reaping the same dead
// owner can only remove that owner's file. rmdir preserves any newer owner.
async function releaseSlot(slot: string, ownerFile?: string) {
  if (ownerFile) await rm(join(slot, ownerFile), { force: true })
  try {
    await rmdir(slot)
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(errno(error) ?? ''))
      throw error
  }
}

async function reapDeadOwner(slot: string) {
  try {
    const entries = await readdir(slot)
    if (!entries.length) {
      await releaseSlot(slot)
      return
    }
    const [file] = entries
    if (entries.length !== 1 || !/^owner-[\da-f-]{36}\.lock$/.test(file)) return
    const owner = JSON.parse(await readFile(join(slot, file), 'utf8')) as {
      host: string
      pid: number
    }
    // ESRCH identifies a dead owner only on the host that recorded this pid.
    if (owner?.host === host && processIsGone(owner.pid))
      await releaseSlot(slot, file)
  } catch (error) {
    if (errno(error) !== 'ENOENT' && !(error instanceof SyntaxError))
      throw error
  }
}

async function cleanAbandonedStages(directory: string) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (!item.isDirectory() || !item.name.startsWith(pendingPrefix)) continue
    const owner = /^(\d+)-([\da-f-]{36})$/.exec(
      item.name.slice(pendingPrefix.length),
    )
    if (owner && processIsGone(Number(owner[1]))) {
      await releaseSlot(join(directory, item.name), `owner-${owner[2]}.lock`)
    }
  }
}

/** Publish the O_EXCL lock file with its pid and host already written. The nonempty
 * directory makes that acquisition atomic on card filesystems without hard links. */
export async function withCardLock<T>(
  directory: string,
  signal: AbortSignal,
  deliver: () => Promise<T>,
): Promise<T> {
  await ensureDir(directory)
  const token = randomUUID()
  const file = `owner-${token}.lock`
  const stage = join(directory, `${pendingPrefix}${process.pid}-${token}`)
  const slot = join(directory, '.lmfg-card-lock')
  await mkdir(stage)
  let acquired = false
  try {
    await writeFile(
      join(stage, file),
      JSON.stringify({ pid: process.pid, host }),
      { flag: 'wx', flush: true },
    )
    const deadline = Date.now() + waitMs
    for (;;) {
      signal.throwIfAborted()
      try {
        await rename(stage, slot)
        acquired = true
        break
      } catch (error) {
        if (!contention.has(errno(error) ?? '')) throw error
      }
      await reapDeadOwner(slot)
      if (Date.now() >= deadline)
        throw new LmfgError('compile.card_busy', {
          message: 'Another delivery holds the card lock.',
          details: { directory },
          retryable: true,
        })
      await delay(25, undefined, { signal })
    }
    await cleanAbandonedStages(directory)
    return await deliver()
  } finally {
    await releaseSlot(acquired ? slot : stage, file)
  }
}
