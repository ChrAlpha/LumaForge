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
import { ensureDir, renameWithRetry } from '../workspace/atomic-fs'

interface LockOwner {
  host: string
  pid: number
}

const host = hostname()
const hostId = createHash('sha256').update(host).digest('hex')
const pendingDirectory =
  /^\.lmfg-card-pending-([\da-f]{64})-([1-9]\d*)-([\da-f-]{36})$/
const ownerFile = (token: string) => `owner-${token}.lock`
const contention = new Set(['EEXIST', 'ENOTEMPTY', 'EBUSY', 'EACCES', 'EPERM'])
const waitMs = 2000

function errno(error: unknown) {
  return (error as NodeJS.ErrnoException).code
}

function canTakeOver(sameHost: boolean, pid: number) {
  if (!sameHost) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return errno(error) === 'ESRCH'
  }
}

// Only remove this acquisition's marker. rmdir preserves a nonempty successor.
async function releaseSlot(slot: string, file?: string) {
  if (file) await rm(join(slot, file), { force: true })
  try {
    await rmdir(slot)
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(errno(error) ?? ''))
      throw error
  }
}

async function reapDeadOwner(
  slot: string,
): Promise<LockOwner | 'released' | undefined> {
  try {
    const entries = await readdir(slot)
    if (!entries.length) {
      await releaseSlot(slot)
      return 'released'
    }
    const [file] = entries
    if (entries.length !== 1 || !/^owner-[\da-f-]{36}\.lock$/.test(file)) return
    const owner = JSON.parse(await readFile(join(slot, file), 'utf8'))
    if (
      typeof owner?.host !== 'string' ||
      !owner.host ||
      !Number.isSafeInteger(owner.pid) ||
      owner.pid <= 0
    )
      return
    if (!canTakeOver(owner.host === host, owner.pid))
      return { host: owner.host, pid: owner.pid }
    await releaseSlot(slot, file)
    return 'released'
  } catch (error) {
    if (
      errno(error) !== 'ENOENT' &&
      !contention.has(errno(error) ?? '') &&
      !(error instanceof SyntaxError)
    )
      throw error
  }
}

async function cleanAbandonedFiles(directory: string) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isFile() && /^\.lmfg-card-[\da-f-]{36}\.tmp$/.test(entry.name))
      await rm(path, { force: true })
    if (!entry.isDirectory()) continue
    const pending = pendingDirectory.exec(entry.name)
    if (!pending) continue
    const [, recordedHostId, pid, token] = pending
    if (canTakeOver(recordedHostId === hostId, Number(pid))) {
      await releaseSlot(path, ownerFile(token))
    }
  }
}

function cardBusy(directory: string, slot: string, owner?: LockOwner) {
  return new LmfgError('compile.card_busy', {
    message: owner
      ? `The card lock records PID ${owner.pid} on ${owner.host}.`
      : 'The card lock is busy.',
    details: { directory, lock_path: slot, ...owner },
    suggestedNextActions: [
      `After confirming no delivery is running on ${owner?.host ?? 'the owning host'}, remove the lock directory ${slot} and retry.`,
    ],
    retryable: true,
  })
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
  const temp = join(directory, `.lmfg-card-${token}.tmp`)
  // Record ownership at mkdir, so recovery can identify even an empty stage.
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
      const owner = await reapDeadOwner(slot)
      if (owner === 'released') continue
      if (Date.now() >= deadline) throw cardBusy(directory, slot, owner)
      await delay(25, undefined, { signal })
    }
    await cleanAbandonedFiles(directory)
    return await deliver(async (path, bytes) => {
      await writeFile(temp, bytes, { flag: 'wx', flush: true, signal })
      signal.throwIfAborted()
      // The lock coordinates lmfg writers. This rename replaces a final file
      // another program creates after the card-name check (F21).
      await renameWithRetry(temp, path)
    })
  } finally {
    try {
      if (acquired) await rm(temp, { force: true })
    } finally {
      await releaseSlot(acquired ? slot : stage, file)
    }
  }
}
