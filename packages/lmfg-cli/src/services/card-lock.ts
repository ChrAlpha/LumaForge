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
import { ensureDir, fileExists, renameWithRetry } from '../workspace/atomic-fs'

const host = hostname()
const hostId = createHash('sha256').update(host).digest('hex')
const tempPath = (directory: string, token: string) =>
  join(directory, `.lmfg-card-${token}.tmp`)
const ownerFile = (token: string) => `owner-${token}.lock`
const busy = (directory: string) =>
  new LmfgError('compile.card_busy', {
    message: 'Another delivery holds the card lock.',
    details: { directory },
    retryable: true,
  })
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

async function reapDeadOwner(directory: string, slot: string) {
  try {
    const entries = await readdir(slot)
    if (!entries.length) return await releaseSlot(slot)
    const [file] = entries
    const marker = /^(owner|revoked)-([\da-f-]{36})\.lock$/.exec(file)
    if (entries.length !== 1 || !marker) return
    const [, state, token] = marker
    const revoked = `revoked-${token}.lock`
    if (state === 'owner') {
      const owner = JSON.parse(await readFile(join(slot, file), 'utf8'))
      if (
        typeof owner?.host !== 'string' ||
        !owner.host ||
        !Number.isSafeInteger(owner.pid) ||
        owner.pid <= 0
      )
        return
      if (owner.host === host && !processIsGone(owner.pid)) return
      // Keep the slot occupied until this owner's publication source is gone.
      // A writer which already checked its marker can then only rename before
      // the next owner enters, or fail because its own temporary path is gone.
      await rename(join(slot, file), join(slot, revoked))
    }
    await rm(tempPath(directory, token), { force: true })
    await releaseSlot(slot, revoked)
  } catch (error) {
    if (
      errno(error) !== 'ENOENT' &&
      !contention.has(errno(error) ?? '') &&
      !(error instanceof SyntaxError)
    )
      throw error
  }
}

async function cleanAbandonedFiles(directory: string, slot: string) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const pending =
      /^\.lmfg-card-pending-([a-f0-9]{64})-(\d+)-([\da-f-]{36})$/.exec(
        item.name,
      )
    if (
      item.isDirectory() &&
      pending &&
      (pending[1] !== hostId || processIsGone(Number(pending[2])))
    ) {
      await releaseSlot(join(directory, item.name), ownerFile(pending[3]))
    }
    const temp = /^\.lmfg-card-([\da-f-]{36})\.tmp$/.exec(item.name)
    if (
      item.isFile() &&
      temp &&
      !(await fileExists(join(slot, ownerFile(temp[1]))))
    ) {
      await rm(join(directory, item.name), { force: true })
    }
  }
}

export type PublishCardFile = (path: string, bytes: Uint8Array) => Promise<void>

/** Publish the O_EXCL lock file with its pid and host already written. The nonempty
 * directory makes that acquisition atomic on card filesystems without hard links. */
export async function withCardLock<T>(
  directory: string,
  signal: AbortSignal,
  deliver: (publish: PublishCardFile) => Promise<T>,
): Promise<T> {
  await ensureDir(directory)
  const token = randomUUID()
  const file = ownerFile(token)
  const temp = tempPath(directory, token)
  const stage = join(
    directory,
    `.lmfg-card-pending-${hostId}-${process.pid}-${token}`,
  )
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
      await reapDeadOwner(directory, slot)
      if (Date.now() >= deadline) throw busy(directory)
      await delay(25, undefined, { signal })
    }
    if (!(await fileExists(join(slot, file)))) throw busy(directory)
    await cleanAbandonedFiles(directory, slot)
    const result = await deliver(async (path, bytes) => {
      await writeFile(temp, bytes, { flag: 'wx', flush: true, signal })
      signal.throwIfAborted()
      if (!(await fileExists(join(slot, file)))) throw busy(directory)
      await renameWithRetry(temp, path)
    })
    if (!(await fileExists(join(slot, file)))) throw busy(directory)
    return result
  } catch (error) {
    if (
      errno(error) === 'ENOENT' &&
      !(await fileExists(join(acquired ? slot : stage, file)))
    )
      throw busy(directory)
    throw error
  } finally {
    try {
      if (acquired) await rm(temp, { force: true })
    } finally {
      await releaseSlot(acquired ? slot : stage, file)
    }
  }
}
