// @vitest-environment node
import { readFile } from 'node:fs/promises'

import {
  ContractFileSchema,
  contractFileSelection,
  lookFileFormat,
  parseLookSource,
  resolveLookSource,
} from '@lumaforge/look-compiler'
import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLookEngine } from './look-engine'
import type { LookLibrary } from './look-library'
import {
  LOOK_LIBRARY_DATABASE,
  LOOK_LIBRARY_VERSION,
  openLookLibrary,
  requestLibraryPersistence,
} from './look-library'

const encoder = new TextEncoder()

function cube(lines: string[], size = 17): Uint8Array {
  const rows: string[] = []
  const last = size - 1
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        rows.push(`${r / last} ${g / last} ${b / last}`)
  return encoder.encode([...lines, `LUT_3D_SIZE ${size}`, ...rows].join('\n'))
}

const metadata = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
const recipe = encoder.encode(
  JSON.stringify({
    schema: 'lumaforge.recipe.v1',
    title: 'Warm',
    size: 5,
    control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
  }),
)
const neon = () =>
  readFile(
    new URL(
      '../../../packages/look-compiler/src/testing/neon-pink-and-blue.xmp',
      import.meta.url,
    ),
  )

const opened: LookLibrary[] = []
async function library(factory = new IDBFactory()) {
  const value = await openLookLibrary({
    engine: createLookEngine(),
    indexedDB: factory,
  })
  opened.push(value)
  return value
}
afterEach(() => {
  for (const value of opened.splice(0)) value.close()
})

/** Read raw stores the way a damaged or newer record would sit in them. */
async function writeRaw(
  factory: IDBFactory,
  store: 'looks' | 'sources',
  key: string,
  value: unknown,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(LOOK_LIBRARY_DATABASE, LOOK_LIBRARY_VERSION)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    if (value === undefined) transaction.objectStore(store).delete(key)
    else transaction.objectStore(store).put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
  db.close()
}

describe('the browser look library', () => {
  it('stores a confirmed look once, lists it, rebuilds it and reports later sources', async () => {
    const looks = await library()
    const bytes = cube(metadata)
    const added = await looks.add({ bytes, filename: 'display.cube' })
    if (added.kind !== 'stored') throw new Error(added.kind)
    expect(added.status).toBe('stored')
    const id = added.record.look_sha256
    expect(await looks.add({ bytes, filename: 'display.cube' })).toMatchObject({
      status: 'same-source',
    })
    expect(
      await looks.add({
        bytes: cube([...metadata, '# a comment']),
        filename: 'copy.cube',
      }),
    ).toMatchObject({
      status: 'different-source',
      record: { provenance: { source: { filename: 'display.cube' } } },
    })
    expect(await looks.list()).toEqual([
      expect.objectContaining({ state: 'ok', lookSha256: id }),
    ])
    const open = await looks.open(id)
    expect(open).toMatchObject({ kind: 'look', record: { look_sha256: id } })
  })

  it('keeps an unconfirmed cube out of the library until a contract confirms it', async () => {
    const looks = await library()
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    const trial = await looks.add({ bytes, filename: 'vlog.cube' })
    expect(trial).toMatchObject({
      kind: 'unconfirmed',
      inspection: { resolution: { kind: 'recommended' } },
    })
    expect(await looks.list()).toEqual([])
    const confirmed = await looks.add({
      bytes,
      filename: 'vlog.cube',
      contract: {
        role: 'combined-look-output',
        inputProfile: 'panasonic-vgamut-vlog',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'bt709',
        outputRange: 'full',
      },
    })
    expect(confirmed).toMatchObject({
      kind: 'stored',
      record: { provenance: { contract_source: 'user' } },
    })
  })

  it('removes a look and keeps a source another look still uses', async () => {
    const looks = await library()
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    const contract = (outputTransfer: string) => ({
      role: 'combined-look-output',
      inputProfile: 'panasonic-vgamut-vlog',
      outputGamut: 'srgb-rec709',
      outputTransfer,
      outputRange: 'full',
    })
    const first = await looks.add({
      bytes,
      filename: 'vlog.cube',
      contract: contract('bt709'),
    })
    const second = await looks.add({
      bytes,
      filename: 'vlog.cube',
      contract: contract('srgb'),
    })
    if (first.kind !== 'stored' || second.kind !== 'stored')
      throw new Error('store')
    await looks.remove(first.record.look_sha256)
    expect(await looks.open(second.record.look_sha256)).toMatchObject({
      kind: 'look',
    })
    await looks.remove(second.record.look_sha256)
    expect(await looks.list()).toEqual([])
  })

  it('lists damage and newer records apart, and refuses a changed source on open', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const added = await looks.add({ bytes: cube(metadata), filename: 'd.cube' })
    if (added.kind !== 'stored') throw new Error(added.kind)
    const { record } = added
    await writeRaw(factory, 'looks', 'a'.repeat(64), {
      record: { ...record, schema: 'lumaforge.look.v2' },
      added_at: 0,
    })
    await writeRaw(factory, 'looks', 'b'.repeat(64), {
      record: {
        ...record,
        identity: {
          ...record.identity,
          operator: { kind: 'np3-fit', version: 1 },
        },
      },
      added_at: 0,
    })
    await writeRaw(factory, 'looks', 'c'.repeat(64), {
      record: { ...record, title: 7 },
      added_at: 0,
    })
    const states = Object.fromEntries(
      (await looks.list()).map((entry) => [entry.lookSha256[0], entry.state]),
    )
    expect(states).toMatchObject({
      a: 'needs-newer',
      b: 'needs-newer',
      c: 'damaged',
    })
    const sourceSha256 = (record.provenance.source as { sha256: string }).sha256
    await writeRaw(factory, 'sources', sourceSha256, {
      filename: 'd.cube',
      bytes: cube([...metadata, '# edited']).buffer,
    })
    expect(await looks.open(record.look_sha256)).toMatchObject({
      kind: 'refused',
      refusal: { code: 'source-mismatch' },
    })
    await writeRaw(factory, 'sources', sourceSha256, undefined)
    expect(await looks.list()).toContainEqual(
      expect.objectContaining({
        lookSha256: record.look_sha256,
        state: 'damaged',
        sourceAvailable: false,
      }),
    )
  })

  it('exports every format as source bytes and a contract file that ingest restates', async () => {
    const looks = await library()
    const inputs: [Uint8Array, string, Record<string, unknown>?][] = [
      [cube(metadata), 'display.cube'],
      [
        cube(['TITLE "V-Log to Rec709"']),
        'vlog.cube',
        {
          role: 'combined-look-output',
          inputProfile: 'panasonic-vgamut-vlog',
          inputRange: 'legal',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'bt709',
          outputRange: 'legal',
        },
      ],
      [new Uint8Array(await neon()), 'neon.xmp'],
      [recipe, 'warm.json'],
      [
        cube(['TITLE "Card"', '#LUMIXPHOTOSTYLE STD'], 2),
        'STYLE.CUBE',
        { role: 'display-look', inputProfile: 'display-srgb' },
      ],
    ]
    for (const [bytes, filename, contract] of inputs) {
      const added = await looks.add({ bytes, filename, contract })
      if (added.kind !== 'stored') throw new Error(`${filename}: ${added.kind}`)
      const exported = await looks.exportLook(added.record.look_sha256)
      if (!exported) throw new Error(filename)
      expect(exported.source.bytes).toEqual(bytes)
      // What `lmfg look ingest <source> --contract <file>` does with the pair.
      const file = ContractFileSchema.parse(
        JSON.parse(JSON.stringify(exported.contract)),
      )
      const format = lookFileFormat(exported.source.filename, {
        prefix: exported.source.bytes,
      })
      if (!format.ok) throw new Error(format.refusal.message)
      const parsed = await parseLookSource(
        {
          filename: exported.source.filename,
          sha256: sha256Hex(exported.source.bytes),
          bytes: exported.source.bytes,
        },
        format.value,
      )
      if (!parsed.ok) throw new Error(parsed.refusal.message)
      const reingested = resolveLookSource(parsed.value, {
        contract: contractFileSelection(file),
      })
      if (!reingested.ok) throw new Error(reingested.refusal.message)
      expect(reingested.value.record.look_sha256).toBe(added.record.look_sha256)
    }
  })

  it('refuses a full store in plain terms and writes nothing', async () => {
    const looks = await library()
    const put = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementationOnce(() => {
        throw new DOMException(
          'The quota has been exceeded.',
          'QuotaExceededError',
        )
      })
    expect(
      await looks.add({ bytes: cube(metadata), filename: 'display.cube' }),
    ).toEqual({ kind: 'quota-exceeded' })
    put.mockRestore()
    expect(await looks.list()).toEqual([])
  })

  it('tells other tabs about changes and closes on a version change', async () => {
    const factory = new IDBFactory()
    const first = await library(factory)
    const second = await library(factory)
    let heard = 0
    second.subscribe(() => heard++)
    await first.add({ bytes: cube(metadata), filename: 'display.cube' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heard).toBe(1)
    let reload = false
    await openLookLibrary({
      engine: createLookEngine(),
      indexedDB: factory,
      onVersionChange: () => (reload = true),
    }).then((value) => opened.push(value))
    const upgrade = factory.open(
      LOOK_LIBRARY_DATABASE,
      LOOK_LIBRARY_VERSION + 1,
    )
    await new Promise<void>((resolve, reject) => {
      upgrade.onsuccess = () => {
        upgrade.result.close()
        resolve()
      }
      upgrade.onerror = () => reject(upgrade.error)
    })
    expect(reload).toBe(true)
  })
})

describe('requestLibraryPersistence', () => {
  it('reports the browser answer, or that it cannot ask', async () => {
    vi.stubGlobal('navigator', { storage: { persist: async () => true } })
    expect(await requestLibraryPersistence()).toBe('granted')
    vi.stubGlobal('navigator', { storage: { persist: async () => false } })
    expect(await requestLibraryPersistence()).toBe('denied')
    vi.stubGlobal('navigator', {})
    expect(await requestLibraryPersistence()).toBe('unavailable')
    vi.unstubAllGlobals()
  })
})
