import { describe, expect, it, vi } from 'vitest'

import { CardReadBackError, writeCardFile } from './card-delivery'

const sha256 = 'abcd'.repeat(16)
const bytes = new TextEncoder().encode('TITLE "Warm"\nLUT_3D_SIZE 2\n')

type Entry = Uint8Array | 'directory'

/** A card root in memory: names as written (case kept, as on a case-sensitive disk). */
function card(entries: Record<string, Entry> = {}, keeps = true) {
  const held = new Map<string, Entry>(Object.entries(entries))
  const writes: string[] = []
  const file = (name: string) =>
    ({
      kind: 'file',
      name,
      async getFile() {
        const entry = held.get(name)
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
            // A card that drops the last byte.
            held.set(name, keeps ? written : written.slice(0, -1))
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
    async *keys() {
      yield* held.keys()
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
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

const locks = {
  request: vi.fn((_name: string, callback: () => Promise<unknown>) =>
    callback(),
  ),
} as unknown as LockManager

describe('writeCardFile', () => {
  it('writes a free name, claims it first, reads it back, and says whether the folder is a card root', async () => {
    const { root, held, writes } = card({ DCIM: 'directory' })
    const names = claims()
    await expect(
      writeCardFile(root, 'Warm', { bytes, sha256 }, names.claim, locks),
    ).resolves.toEqual({ filename: 'WARM.CUBE', written: true, dcim: true })
    expect(writes).toEqual(['WARM.CUBE'])
    expect(held.get('WARM.CUBE')).toEqual(bytes)
    expect(names.held.get('WARM.CUBE')).toBe(sha256)
    expect(locks.request).toHaveBeenCalledWith(
      'lumaforge.card.WARM.CUBE',
      expect.any(Function),
    )

    const plain = card()
    await expect(
      writeCardFile(
        plain.root,
        'Warm',
        { bytes, sha256 },
        claims().claim,
        locks,
      ),
    ).resolves.toMatchObject({ dcim: false })
  })

  it('reuses a file that already holds the bytes, under any spelling, and writes nothing', async () => {
    const { root, writes } = card({ 'warm.cube': bytes.slice() })
    await expect(
      writeCardFile(root, 'Warm', { bytes, sha256 }, claims().claim, locks),
    ).resolves.toEqual({ filename: 'WARM.CUBE', written: false, dcim: false })
    expect(writes).toEqual([])
  })

  it('never replaces a file: another file, a folder or two spellings pass the name to the next', async () => {
    const other = new TextEncoder().encode('other')
    for (const entries of [
      { 'WARM.CUBE': other } as Record<string, Entry>,
      { 'Warm.Cube': 'directory' as const },
      { 'warm.cube': bytes.slice(), 'WARM.CUBE': bytes.slice() },
    ]) {
      const { root, held, writes } = card(entries)
      const names = claims()
      await expect(
        writeCardFile(root, 'Warm', { bytes, sha256 }, names.claim, locks),
      ).resolves.toMatchObject({ filename: 'WARMABCD.CUBE', written: true })
      expect(writes).toEqual(['WARMABCD.CUBE'])
      for (const [name, entry] of Object.entries(entries))
        expect(held.get(name)).toEqual(entry)
      expect([...names.held.keys()]).toEqual(['WARMABCD.CUBE'])
    }
  })

  it('passes over a name another artifact claimed, even where the card is free', async () => {
    const { root, writes } = card()
    const names = claims({ 'WARM.CUBE': 'f'.repeat(64) })
    await expect(
      writeCardFile(root, 'Warm', { bytes, sha256 }, names.claim, locks),
    ).resolves.toMatchObject({ filename: 'WARMABCD.CUBE', written: true })
    expect(writes).toEqual(['WARMABCD.CUBE'])
  })

  it('fails when the card does not give the bytes back', async () => {
    const { root } = card({}, false)
    const written = writeCardFile(
      root,
      'Warm',
      { bytes, sha256 },
      claims().claim,
      locks,
    )
    await expect(written).rejects.toBeInstanceOf(CardReadBackError)
    await expect(written).rejects.toMatchObject({ filename: 'WARM.CUBE' })
  })
})
