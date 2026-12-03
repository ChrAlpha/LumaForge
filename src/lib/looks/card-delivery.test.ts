import { describe, expect, it, vi } from 'vitest'

import { CardReadBackError, writeCardFile } from './card-delivery'

const sha256 = 'abcd'.repeat(16)
const bytes = new TextEncoder().encode('TITLE "Warm"\nLUT_3D_SIZE 2\n')

type Entry = Uint8Array | 'directory' | 'unreadable'

/**
 * A card root in memory: names as written (case kept, as on a
 * case-sensitive disk). `resolves` maps a requested name to the entry the
 * volume opens for it; by default only the exact name.
 */
function card(
  entries: Record<string, Entry> = {},
  {
    written: after = 'kept',
    resolves = (name: string) => name,
  }: {
    /** What a written file reads back as: itself, short of its last byte, or gone with the volume. */
    written?: 'kept' | 'short' | 'gone'
    resolves?: (name: string) => string
  } = {},
) {
  const held = new Map<string, Entry>(Object.entries(entries))
  const writes: string[] = []
  const file = (name: string) =>
    ({
      kind: 'file',
      name,
      async isSameEntry(other: FileSystemHandle) {
        return other.name === name
      },
      async getFile() {
        const entry = held.get(name)
        if (entry === 'unreadable')
          throw new DOMException(name, 'NotReadableError')
        if (entry === undefined || entry === 'directory')
          throw new DOMException(name, 'NotFoundError')
        return new File([entry.slice()], name)
      },
      async createWritable() {
        let written = new Uint8Array()
        return {
          async write(chunk: Uint8Array) {
            written = chunk.slice()
          },
          async close() {
            writes.push(name)
            if (after !== 'gone')
              held.set(name, after === 'kept' ? written : written.slice(0, -1))
          },
        }
      },
    }) as unknown as FileSystemFileHandle
  const root = {
    kind: 'directory',
    async *entries() {
      for (const [name, entry] of held)
        yield [name, { kind: entry === 'directory' ? 'directory' : 'file' }]
    },
    async getFileHandle(requested: string, options?: { create?: boolean }) {
      const name = resolves(requested)
      const entry = held.get(name)
      if (entry === 'directory')
        throw new DOMException(name, 'TypeMismatchError')
      if (!entry && !options?.create)
        throw new DOMException(name, 'NotFoundError')
      return file(name)
    },
  } as unknown as FileSystemDirectoryHandle
  return { root, held, writes }
}

function claims(holders: Record<string, string> = {}) {
  const held = new Map(Object.entries(holders))
  return {
    held,
    claim: vi.fn(async (filename: string, digest: string) => {
      const holder = held.get(filename)
      if (holder === undefined) held.set(filename, digest)
      return holder === undefined || holder === digest
    }),
  }
}

/**
 * Exclusive Web Locks that queue as a browser's do: a request waits until
 * every earlier holder of its name settles, then runs.
 */
function queuedLocks(): LockManager {
  const tails = new Map<string, Promise<unknown>>()
  return {
    request(name: string, callback: LockGrantedCallback<unknown>) {
      const granted = (tails.get(name) ?? Promise.resolve()).then(() =>
        callback({ name, mode: 'exclusive' } as Lock),
      )
      tails.set(
        name,
        granted.catch(() => undefined),
      )
      return granted
    },
  } as unknown as LockManager
}

const locks = queuedLocks()
const artifact = { bytes, sha256 }
/** K with the Kelvin sign, which no ASCII card name spells. */
const KELVIN = '\u212A.CUBE'

describe('writeCardFile', () => {
  it('writes a free name, claims it first, reads it back, and says whether the folder is a card root', async () => {
    const { root, held, writes } = card({ DCIM: 'directory' })
    const names = claims()
    await expect(
      writeCardFile(root, 'Warm', artifact, names.claim, locks),
    ).resolves.toEqual({ filename: 'WARM.CUBE', written: true, dcim: true })
    expect(writes).toEqual(['WARM.CUBE'])
    expect(held.get('WARM.CUBE')).toEqual(bytes)
    expect(names.held.get('WARM.CUBE')).toBe(sha256)

    const plain = card()
    await expect(
      writeCardFile(plain.root, 'Warm', artifact, claims().claim, locks),
    ).resolves.toMatchObject({ dcim: false })
  })

  it('reuses a file that already holds the bytes, under any spelling, and writes nothing', async () => {
    // A case-folding card opens the listed spelling for the name.
    const { root, writes } = card(
      { 'warm.cube': bytes.slice() },
      { resolves: (name) => name.toLowerCase() },
    )
    await expect(
      writeCardFile(root, 'Warm', artifact, claims().claim, locks),
    ).resolves.toEqual({ filename: 'WARM.CUBE', written: false, dcim: false })
    expect(writes).toEqual([])
  })

  it('never replaces a file it finds: another file, a folder, two spellings or one it cannot read pass the name to the next', async () => {
    const other = new TextEncoder().encode('other')
    const cards: Array<Record<string, Entry>> = [
      { 'WARM.CUBE': other },
      { 'Warm.Cube': 'directory' },
      { 'warm.cube': bytes.slice(), 'WARM.CUBE': bytes.slice() },
      { 'WARM.CUBE': 'unreadable' },
    ]
    for (const entries of cards) {
      const { root, held, writes } = card(entries)
      const names = claims()
      await expect(
        writeCardFile(root, 'Warm', artifact, names.claim, locks),
      ).resolves.toMatchObject({ filename: 'WARMABCD.CUBE', written: true })
      expect(writes).toEqual(['WARMABCD.CUBE'])
      for (const [name, entry] of Object.entries(entries))
        expect(held.get(name)).toEqual(entry)
      expect([...names.held.keys()]).toEqual(['WARMABCD.CUBE'])
    }
  })

  it('takes the name as the volume resolves it: an entry no spelling lists, or another file than the listed one, occupies it', async () => {
    // A normalization-insensitive disk opens the Kelvin sign's file for K.
    const kelvin = new TextEncoder().encode('kelvin')
    const folded = card(
      { [KELVIN]: kelvin },
      { resolves: (name) => (name === 'K.CUBE' ? KELVIN : name) },
    )
    await expect(
      writeCardFile(folded.root, 'K', artifact, claims().claim, locks),
    ).resolves.toMatchObject({ filename: 'KABCD.CUBE', written: true })
    expect(folded.held.get(KELVIN)).toEqual(kelvin)
    expect(folded.writes).toEqual(['KABCD.CUBE'])

    // The listed spelling holds the bytes, but the name opens another file.
    const split = card(
      { 'warm.cube': bytes.slice(), other: bytes.slice() },
      { resolves: (name) => (name === 'WARM.CUBE' ? 'other' : name) },
    )
    await expect(
      writeCardFile(split.root, 'Warm', artifact, claims().claim, locks),
    ).resolves.toMatchObject({ filename: 'WARMABCD.CUBE', written: true })
  })

  it('passes over a name another artifact claimed, even where the card is free', async () => {
    const { root, writes } = card()
    const names = claims({ 'WARM.CUBE': 'f'.repeat(64) })
    await expect(
      writeCardFile(root, 'Warm', artifact, names.claim, locks),
    ).resolves.toMatchObject({ filename: 'WARMABCD.CUBE', written: true })
    expect(writes).toEqual(['WARMABCD.CUBE'])
  })

  it('writes a file once when two tabs deliver it to one card at once', async () => {
    const { root, writes } = card()
    const names = claims()
    const results = await Promise.all([
      writeCardFile(root, 'Warm', artifact, names.claim, locks),
      writeCardFile(root, 'Warm', artifact, names.claim, locks),
    ])
    expect(writes).toEqual(['WARM.CUBE'])
    expect(results.map((result) => result.written).toSorted()).toEqual([
      false,
      true,
    ])
  })

  it('fails when the file does not read back as written, other bytes or none, naming the file', async () => {
    for (const after of ['short', 'gone'] as const) {
      const { root } = card(
        { 'WARM.CUBE': new TextEncoder().encode('other') },
        { written: after },
      )
      const written = writeCardFile(
        root,
        'Warm',
        artifact,
        claims().claim,
        locks,
      )
      await expect(written).rejects.toBeInstanceOf(CardReadBackError)
      await expect(written).rejects.toMatchObject({
        filename: 'WARMABCD.CUBE',
      })
    }
  })
})
