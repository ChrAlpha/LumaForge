import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { CompileResult, TargetDelivery } from '@lumaforge/look-compiler'
import { canonicalLumixCardFilename } from '@lumaforge/look-compiler'

import type { PublishCardFile } from './card-lock'
import { withCardLock } from './card-lock'
import { claimCardName } from './compiled-names'

async function cardEntryStat(path: string) {
  try {
    return await lstat(path, { bigint: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function resolveCardFile(
  directory: string,
  entries: string[],
  name: string,
  bytes: Uint8Array,
) {
  const path = join(directory, name)
  const candidate = await cardEntryStat(path)
  const matches = entries.filter(
    (entry) => canonicalLumixCardFilename(entry) === name,
  )
  if (!matches.length) return candidate ? null : { path, exists: false }
  if (matches.length > 1) return null
  const entryPath = join(directory, matches[0])
  const stat = await cardEntryStat(entryPath)
  // A case-sensitive card can have just the lowercase spelling. When the
  // requested path already resolves, reuse only the entry it resolves to.
  if (
    !stat?.isFile() ||
    stat.size !== BigInt(bytes.byteLength) ||
    (candidate && (candidate.dev !== stat.dev || candidate.ino !== stat.ino))
  )
    return null
  try {
    return (await readFile(entryPath)).equals(bytes)
      ? { path: entryPath, exists: true }
      : null
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EACCES' || code === 'EPERM') return null
    throw error
  }
}

export async function deliverCompiledCube(
  root: string,
  cardFilename: Extract<TargetDelivery, { kind: 'card-root' }>['cardFilename'],
  title: string,
  artifact: NonNullable<CompileResult['artifact']>,
  directory: string | null,
  signal: AbortSignal,
) {
  async function assign(card?: {
    directory: string
    publish: PublishCardFile
  }) {
    const entries = card ? await readdir(card.directory) : []
    const unavailable = new Map<string, null>()
    for (;;) {
      const name = cardFilename(title, artifact.sha256, unavailable)
      unavailable.set(name, null)
      const file = card
        ? await resolveCardFile(card.directory, entries, name, artifact.bytes)
        : null
      if (card && !file) continue
      const claim = await claimCardName(root, name, artifact.sha256)
      if (!claim) continue
      if (card && file && !file.exists)
        await card.publish(file.path, artifact.bytes)
      return { claim, path: file?.path ?? null }
    }
  }
  if (!directory) return assign()
  return withCardLock(directory, signal, (publish) =>
    assign({ directory, publish }),
  )
}
