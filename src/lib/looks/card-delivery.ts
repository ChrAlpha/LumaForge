import {
  assignCardFilename,
  cardEntriesNamed,
} from '@lumaforge/look-compiler/card-names'

/** The bytes a LUMIX card file holds, and their SHA-256. */
export interface CardArtifact {
  readonly bytes: Uint8Array
  readonly sha256: string
}

export interface CardWrite {
  /** The card name the file is under. */
  readonly filename: string
  /** Written now, or already on the card with these bytes. */
  readonly written: boolean
  /** Whether the picked folder holds a DCIM folder, as a card's root does. */
  readonly dcim: boolean
}

/** The file written under `filename` did not read back as written: other bytes, or none. */
export class CardReadBackError extends Error {
  constructor(
    readonly filename: string,
    options?: ErrorOptions,
  ) {
    super(`${filename} did not read back as written.`, options)
    this.name = 'CardReadBackError'
  }
}

type DirectoryPicker = (options: {
  id: string
  mode: 'readwrite'
}) => Promise<FileSystemDirectoryHandle>

function directoryPicker(): DirectoryPicker | undefined {
  const picker = (globalThis as { showDirectoryPicker?: unknown })
    .showDirectoryPicker
  return typeof picker === 'function' ? (picker as DirectoryPicker) : undefined
}

/** Whether this browser can write to a folder the user picks (the File System Access API). */
export function canWriteCards(): boolean {
  return directoryPicker() !== undefined
}

/** Ask the user for the card's root folder, with write access. */
export function pickCardRoot(): Promise<FileSystemDirectoryHandle> {
  const picker = directoryPicker()
  if (!picker)
    return Promise.reject(
      new DOMException('No directory picker.', 'NotSupportedError'),
    )
  return picker({ id: 'lumaforge-card', mode: 'readwrite' })
}

async function sameBytes(file: File, bytes: Uint8Array) {
  if (file.size !== bytes.byteLength) return false
  const held = new Uint8Array(await file.arrayBuffer())
  return held.every((byte, index) => byte === bytes[index])
}

function domErrorNamed(error: unknown, ...names: string[]) {
  return error instanceof DOMException && names.includes(error.name)
}

/** What a root entry is: a file, a folder, or nothing under the name. */
async function entryAt(
  root: FileSystemDirectoryHandle,
  name: string,
): Promise<FileSystemFileHandle | 'folder' | null> {
  try {
    return await root.getFileHandle(name)
  } catch (error) {
    if (domErrorNamed(error, 'TypeMismatchError')) return 'folder'
    if (domErrorNamed(error, 'NotFoundError')) return null
    throw error
  }
}

/** Whether a file holds the bytes; a file this page cannot read holds others. */
async function holdsBytes(handle: FileSystemFileHandle, bytes: Uint8Array) {
  try {
    return await sameBytes(await handle.getFile(), bytes)
  } catch (error) {
    if (domErrorNamed(error, 'NotReadableError', 'NotAllowedError'))
      return false
    throw error
  }
}

/**
 * Where a card name stands on the root, as `lmfg` probes a card: free, the
 * file already there, or occupied. The root's listing and the name as the
 * volume resolves it must agree: a volume may resolve the name to an entry
 * no ASCII spelling of it lists (a normalization-insensitive disk), and
 * two spellings, a folder, or a file that is not the listed one occupy it.
 */
async function probeCardName(
  root: FileSystemDirectoryHandle,
  names: readonly string[],
  filename: string,
): Promise<'free' | 'occupied' | FileSystemFileHandle> {
  const spelled = cardEntriesNamed(names, filename)
  if (spelled.length > 1) return 'occupied'
  const resolved = await entryAt(root, filename)
  if (resolved === 'folder') return 'occupied'
  if (!spelled.length) return resolved ? 'occupied' : 'free'
  const listed = await entryAt(root, spelled[0])
  if (!listed || listed === 'folder') return 'occupied'
  if (resolved && !(await resolved.isSameEntry(listed))) return 'occupied'
  return listed
}

/**
 * Write a LUMIX card file to a card's root, as `lmfg look compile --out`
 * delivers one: each name the rule gives the title, in order, is probed
 * under a lock of its own across this browser's tabs. A free name is
 * written; a file already holding the bytes is reused; anything else under
 * the name leaves it to the next. The library claims the name for the
 * artifact before anything is written, and a name another artifact holds
 * is passed over too. No file the probe finds is replaced, and a written
 * file is read back. The lock fences this browser's tabs only: the File
 * System Access API cannot create a file only if it is absent, so a writer
 * outside this browser at the same moment is not fenced.
 */
export async function writeCardFile(
  root: FileSystemDirectoryHandle,
  title: string,
  artifact: CardArtifact,
  claim: (filename: string, sha256: string) => Promise<boolean>,
  locks: LockManager = navigator.locks,
): Promise<CardWrite> {
  return assignCardFilename(title, artifact.sha256, (filename) =>
    locks.request(`lumaforge.card.${filename}`, async () => {
      // Read under the lock: another tab may have just written this name.
      const names: string[] = []
      let dcim = false
      for await (const [name, handle] of root.entries()) {
        names.push(name)
        if (handle.kind === 'directory' && name.toUpperCase() === 'DCIM')
          dcim = true
      }
      const found = await probeCardName(root, names, filename)
      if (found === 'occupied') return null
      if (found !== 'free') {
        if (!(await holdsBytes(found, artifact.bytes))) return null
        if (!(await claim(filename, artifact.sha256))) return null
        return { filename, written: false, dcim }
      }
      if (!(await claim(filename, artifact.sha256))) return null
      const handle = await root.getFileHandle(filename, { create: true })
      const writable = await handle.createWritable()
      await writable.write(artifact.bytes as BufferSource)
      await writable.close()
      // The write stands from here: any failure to read it back as written
      // names the file, so the user can find it on the card.
      let kept: boolean
      try {
        kept = await sameBytes(await handle.getFile(), artifact.bytes)
      } catch (error) {
        throw new CardReadBackError(filename, { cause: error })
      }
      if (!kept) throw new CardReadBackError(filename)
      return { filename, written: true, dcim }
    }),
  )
}
