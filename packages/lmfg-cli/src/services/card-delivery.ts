import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { CompileResult } from '@lumaforge/look-compiler'
import { panasonicLumixCube as target } from '@lumaforge/look-compiler'

import { renameWithRetry } from '../workspace/atomic-fs'
import { withCardLock } from './card-lock'
import { claimCardName } from './compiled-names'

export async function deliverCompiledCube(
  root: string,
  title: string,
  artifact: NonNullable<CompileResult['artifact']>,
  directory: string | null,
  signal: AbortSignal,
) {
  async function assign(card?: { directory: string; temp: string }) {
    const entries = card
      ? await readdir(card.directory, { withFileTypes: true })
      : []
    const unavailable = new Map<string, null>()
    for (;;) {
      const name = target.cardFilename(title, artifact.sha256, unavailable)
      unavailable.set(name, null)
      const existing = entries.find(
        (entry) => entry.name.toUpperCase() === name,
      )
      const path = card ? join(card.directory, existing?.name ?? name) : null
      if (
        existing &&
        path &&
        (!existing.isFile() || !(await readFile(path)).equals(artifact.bytes))
      )
        continue
      const claim = await claimCardName(root, name, artifact.sha256)
      if (!claim) continue
      if (card && path && !existing) {
        await writeFile(card.temp, artifact.bytes, {
          flag: 'wx',
          flush: true,
          signal,
        })
        signal.throwIfAborted()
        await renameWithRetry(card.temp, path)
      }
      return { claim, path }
    }
  }
  if (!directory) return assign()
  return withCardLock(directory, signal, async () => {
    const temp = join(directory, '.lmfg-card-delivery.tmp')
    await rm(temp, { force: true })
    try {
      return await assign({ directory, temp })
    } finally {
      await rm(temp, { force: true })
    }
  })
}
