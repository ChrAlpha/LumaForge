import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { CompileResult } from '@lumaforge/look-compiler'
import {
  canonicalLumixCardFilename,
  panasonicLumixCube as target,
} from '@lumaforge/look-compiler'

import type { PublishCardFile } from './card-lock'
import { withCardLock } from './card-lock'
import { claimCardName } from './compiled-names'

export async function deliverCompiledCube(
  root: string,
  title: string,
  artifact: NonNullable<CompileResult['artifact']>,
  directory: string | null,
  signal: AbortSignal,
) {
  async function assign(card?: {
    directory: string
    publish: PublishCardFile
  }) {
    const entries = card
      ? await readdir(card.directory, { withFileTypes: true })
      : []
    const unavailable = new Map<string, null>()
    for (;;) {
      const name = target.cardFilename(title, artifact.sha256, unavailable)
      unavailable.set(name, null)
      const existing = entries.find(
        (entry) => canonicalLumixCardFilename(entry.name) === name,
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
      if (card && path && !existing) await card.publish(path, artifact.bytes)
      return { claim, path }
    }
  }
  if (!directory) return assign()
  return withCardLock(directory, signal, (publish) =>
    assign({ directory, publish }),
  )
}
