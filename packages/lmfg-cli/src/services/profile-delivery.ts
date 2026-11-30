import { randomUUID } from 'node:crypto'
import { link, lstat, open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { LmfgError } from '../protocol/errors'

/**
 * Publish a profile into a folder without ever replacing a file there. The
 * bytes are flushed to a temporary file beside it and hard-linked to their
 * name, so the name appears complete or not at all. A file already holding
 * the same bytes is reused; any other file under the name is the user's to
 * resolve.
 */
export async function deliverProfile(
  directory: string,
  filename: string,
  bytes: Uint8Array,
): Promise<string> {
  const path = join(directory, filename)
  const temporary = join(directory, `.lmfg-profile-${randomUUID()}.tmp`)
  const file = await open(temporary, 'wx')
  try {
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    await link(temporary, path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (!(await holdsBytes(path, bytes)))
      throw new LmfgError('compile.out_conflict', {
        message: `${path} already holds a different file.`,
        details: { path },
        suggestedNextActions: [
          `Remove or rename ${path}, or choose another --out folder.`,
        ],
      })
  } finally {
    await rm(temporary, { force: true })
  }
  return path
}

async function holdsBytes(path: string, bytes: Uint8Array) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size !== bytes.byteLength) return false
  return (await readFile(path)).equals(bytes)
}
