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

/** The card did not give back the bytes written under `filename`. */
export class CardReadBackError extends Error {
  constructor(readonly filename: string) {
    super(`The card did not keep ${filename} as written.`)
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

/** A file handle for a root entry, or null when the entry is a folder or gone. */
async function fileEntry(root: FileSystemDirectoryHandle, name: string) {
  try {
    return await root.getFileHandle(name)
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'TypeMismatchError' || error.name === 'NotFoundError')
    )
      return null
    throw error
  }
}

/**
 * Write a LUMIX card file to a card's root, as `lmfg look compile --out`
 * delivers one: each name the rule gives the title, in order, is probed
 * under a lock of its own across this browser's tabs. A name no entry
 * spells is free; a file already holding the bytes is reused; another
 * file, a folder or two spellings leave the name to the next. The library
 * claims the name for the artifact before anything is written, and a name
 * another artifact holds is passed over too. No file is ever replaced, and
 * a written file is read back.
 */
export async function writeCardFile(
  root: FileSystemDirectoryHandle,
  title: string,
  artifact: CardArtifact,
  claim: (filename: string, sha256: string) => Promise<boolean>,
  locks: LockManager = navigator.locks,
): Promise<CardWrite> {
  let dcim = false
  for await (const [name, handle] of root.entries())
    if (handle.kind === 'directory' && name.toUpperCase() === 'DCIM')
      dcim = true

  return assignCardFilename(title, artifact.sha256, (filename) =>
    locks.request(`lumaforge.card.${filename}`, async () => {
      // Read under the lock: another tab may have just written this name.
      const names: string[] = []
      for await (const name of root.keys()) names.push(name)
      const spelled = cardEntriesNamed(names, filename)
      if (spelled.length > 1) return null
      if (spelled.length === 1) {
        const held = await fileEntry(root, spelled[0])
        if (!held || !(await sameBytes(await held.getFile(), artifact.bytes)))
          return null
        if (!(await claim(filename, artifact.sha256))) return null
        return { filename, written: false, dcim }
      }
      if (!(await claim(filename, artifact.sha256))) return null
      const handle = await root.getFileHandle(filename, { create: true })
      const writable = await handle.createWritable()
      await writable.write(artifact.bytes as BufferSource)
      await writable.close()
      if (!(await sameBytes(await handle.getFile(), artifact.bytes)))
        throw new CardReadBackError(filename)
      return { filename, written: true, dcim }
    }),
  )
}
