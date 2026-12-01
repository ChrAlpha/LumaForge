// @vitest-environment node
import { readFile } from 'node:fs/promises'

import type { LookRecord } from '@lumaforge/render-engine/manifest'
import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLookEngine } from './look-engine'
import type { LookLibrary, OpenLookLibraryOptions } from './look-library'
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
const vlogContract = (outputTransfer = 'bt709') => ({
  role: 'combined-look-output',
  inputProfile: 'panasonic-vgamut-vlog',
  outputGamut: 'srgb-rec709',
  outputTransfer,
  outputRange: 'full',
})
const recipe = encoder.encode(
  JSON.stringify({
    schema: 'lumaforge.recipe.v1',
    title: 'Warm',
    size: 5,
    control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
  }),
)
const neon = async () =>
  new Uint8Array(
    await readFile(
      new URL(
        '../../../packages/look-compiler/src/testing/neon-pink-and-blue.xmp',
        import.meta.url,
      ),
    ),
  )

const opened: LookLibrary[] = []
async function library(
  factory = new IDBFactory(),
  options: Omit<OpenLookLibraryOptions, 'indexedDB'> = {},
) {
  const opening = await openLookLibrary({
    engine: createLookEngine(),
    indexedDB: factory,
    ...options,
  })
  if (opening.kind !== 'open') throw new Error(opening.kind)
  opened.push(opening.library)
  return opening.library
}
afterEach(() => {
  for (const value of opened.splice(0)) value.close()
  vi.restoreAllMocks()
})

async function raw(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(LOOK_LIBRARY_DATABASE, LOOK_LIBRARY_VERSION)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Write or delete a raw value, as a damaged or newer record would sit in the store. */
async function writeRaw(
  factory: IDBFactory,
  store: 'looks' | 'sources',
  key: string,
  value: unknown,
) {
  const db = await raw(factory)
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    if (value === undefined) transaction.objectStore(store).delete(key)
    else transaction.objectStore(store).put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
  db.close()
}

async function rawKeys(factory: IDBFactory, store: 'looks' | 'sources') {
  const db = await raw(factory)
  const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAllKeys()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  db.close()
  return keys.map(String)
}

async function stored(looks: LookLibrary, bytes: Uint8Array, filename: string) {
  const added = await looks.add({ bytes, filename })
  if (added.kind !== 'stored') throw new Error(added.kind)
  return added.record
}

const sourceOf = (record: LookRecord) =>
  record.provenance.source.kind === 'file'
    ? record.provenance.source.sha256
    : record.provenance.source.asset_sha256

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
    expect(await looks.open(id)).toMatchObject({
      kind: 'look',
      record: { look_sha256: id },
    })
  })

  it('answers an unconfirmed cube and contract trials without storing them', async () => {
    const looks = await library()
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    expect(await looks.add({ bytes, filename: 'vlog.cube' })).toMatchObject({
      kind: 'unconfirmed',
      inspection: { resolution: { kind: 'recommended' } },
    })
    expect(
      await looks.resolve({
        bytes,
        filename: 'vlog.cube',
        contract: vlogContract(),
      }),
    ).toMatchObject({ kind: 'look' })
    expect(
      await looks.resolve({
        bytes,
        filename: 'renamed.cube',
        contract: vlogContract(),
      }),
    ).toMatchObject({
      record: { provenance: { source: { filename: 'renamed.cube' } } },
    })
    expect(await looks.list()).toEqual([])
    expect(
      await looks.add({
        bytes,
        filename: 'vlog.cube',
        contract: vlogContract(),
      }),
    ).toMatchObject({
      kind: 'stored',
      record: { provenance: { contract_source: 'user' } },
    })
  })

  it('removes a look, its source with the last reference, and never a record it cannot read', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    const add = (transfer: string) =>
      looks.add({
        bytes,
        filename: 'vlog.cube',
        contract: vlogContract(transfer),
      })
    const first = await add('bt709')
    const second = await add('srgb')
    if (first.kind !== 'stored' || second.kind !== 'stored')
      throw new Error('store')
    expect(await looks.remove(first.record.look_sha256)).toEqual({
      kind: 'removed',
    })
    expect(await rawKeys(factory, 'sources')).toEqual([sourceOf(second.record)])
    expect(await looks.remove(second.record.look_sha256)).toEqual({
      kind: 'removed',
    })
    expect(await rawKeys(factory, 'sources')).toEqual([])
    expect(await looks.remove('0'.repeat(64))).toEqual({ kind: 'missing' })

    const kept = await stored(looks, cube(metadata), 'display.cube')
    await writeRaw(factory, 'looks', 'f'.repeat(64), {
      record: { ...kept, schema: 'lumaforge.look.v2', provenance: {} },
      added_at: 0,
    })
    expect(await looks.remove('f'.repeat(64))).toEqual({ kind: 'needs-newer' })
    // A record whose source this build cannot read might use the bytes.
    expect(await looks.remove(kept.look_sha256)).toEqual({ kind: 'removed' })
    expect(await rawKeys(factory, 'sources')).toEqual([sourceOf(kept)])
    expect(await rawKeys(factory, 'looks')).toEqual(['f'.repeat(64)])
  })

  it('keeps every record a newer build could write, and calls only real damage damaged', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const record = await stored(looks, cube(metadata), 'd.cube')
    const contract = record.identity.contract
    const widened: Record<string, unknown> = {
      schema: { ...record, schema: 'lumaforge.look.v2' },
      transfer: {
        ...record,
        identity: {
          ...record.identity,
          contract: {
            ...contract,
            input: { ...contract.input, transfer: 'n-log' },
          },
        },
      },
      role: {
        ...record,
        identity: {
          ...record.identity,
          contract: { ...contract, role: 'camera-native' },
        },
      },
      authoredFor: {
        ...record,
        provenance: {
          ...record.provenance,
          authored_for: 'nikon-picture-control',
        },
      },
      field: { ...record, provenance: { ...record.provenance, note: 'kept' } },
      contractSource: {
        ...record,
        provenance: { ...record.provenance, contract_source: 'camera' },
      },
      assumption: {
        ...record,
        provenance: {
          ...record.provenance,
          assumptions: ['output-range-assumed-full'],
        },
      },
      encoding: {
        ...record,
        identity: {
          ...record.identity,
          operator: {
            ...record.identity.operator,
            data_encoding: 'float16-le',
          },
        },
      },
      identityVersion: {
        ...record,
        identity: { ...record.identity, look_identity_version: 2 },
      },
      operator: {
        ...record,
        identity: { ...record.identity, operator: { kind: 'np3-fit' } },
      },
      sourceFormat: {
        ...record,
        provenance: {
          ...record.provenance,
          source: { ...record.provenance.source, format: 'np3' },
        },
      },
    }
    const ids = Object.keys(widened).map(
      (name, index) => [name, index.toString(16).padStart(64, 'a')] as const,
    )
    for (const [name, id] of ids)
      await writeRaw(factory, 'looks', id, {
        record: widened[name],
        added_at: 0,
      })
    await writeRaw(factory, 'looks', 'b'.repeat(64), {
      record: 'corrupt',
      added_at: 0,
    })
    await writeRaw(factory, 'looks', 'c'.repeat(64), { record, added_at: 0 })
    const states = new Map(
      (await looks.list()).map((entry) => [entry.lookSha256, entry.state]),
    )
    for (const [name, id] of ids)
      expect([name, states.get(id)]).toEqual([name, 'needs-newer'])
    expect(states.get('b'.repeat(64))).toBe('damaged')
    expect(states.get('c'.repeat(64))).toBe('damaged')
    expect(states.get(record.look_sha256)).toBe('ok')
  })

  it('marks a refused rebuild damaged for the session and still exports its bytes', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const record = await stored(looks, cube(metadata), 'd.cube')
    const edited = cube([...metadata, '# edited'])
    await writeRaw(factory, 'sources', sourceOf(record), {
      filename: 'd.cube',
      format: 'cube',
      bytes: edited.slice().buffer,
    })
    expect(await looks.open(record.look_sha256)).toMatchObject({
      kind: 'refused',
      refusal: { code: 'source-mismatch' },
    })
    expect(await looks.list()).toEqual([
      expect.objectContaining({
        state: 'damaged',
        record: expect.objectContaining({ look_sha256: record.look_sha256 }),
        sourceAvailable: true,
      }),
    ])
    expect(await looks.exportLook(record.look_sha256)).toMatchObject({
      source: { filename: 'd.cube', bytes: edited },
      contract: { role: 'display-look' },
    })
    await writeRaw(factory, 'sources', sourceOf(record), undefined)
    expect(await looks.list()).toEqual([
      expect.objectContaining({ state: 'damaged', sourceAvailable: false }),
    ])
    expect(await looks.open(record.look_sha256)).toMatchObject({
      kind: 'damaged',
    })
    expect(await looks.exportLook(record.look_sha256)).toBeNull()
    expect(await looks.open('0'.repeat(64))).toEqual({ kind: 'missing' })
  })

  it('reopens a catalog look stored under a title, and exports it under its format', async () => {
    const looks = await library()
    const bytes = cube([])
    const added = await looks.add({
      bytes,
      filename: 'Warm Portra',
      format: 'cube',
      contract: { role: 'display-look', inputProfile: 'display-srgb' },
      source: {
        kind: 'catalog',
        catalog_url: 'https://example.com/catalog.json',
        entry_url: 'https://example.com/entry.json',
        entry_id: 'portra',
        entry_version: '1',
        asset_sha256: sha256Hex(bytes),
        license: 'CC0-1.0',
      },
    })
    if (added.kind !== 'stored') throw new Error(added.kind)
    expect(added.record.provenance).toMatchObject({
      source: { kind: 'catalog', entry_id: 'portra' },
      contract_source: 'catalog',
    })
    expect(await looks.open(added.record.look_sha256)).toMatchObject({
      kind: 'look',
    })
    expect(await looks.exportLook(added.record.look_sha256)).toMatchObject({
      source: { filename: 'Warm Portra.cube' },
    })
  })

  it('exports every format under a name that reads in its format, with its contract', async () => {
    const looks = await library()
    const inputs: [Uint8Array, string, Record<string, unknown>?][] = [
      [cube(metadata), 'display.cube'],
      [await neon(), 'neon.xmp'],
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
      expect(await looks.exportLook(added.record.look_sha256)).toEqual({
        source: { filename, bytes },
        format:
          added.record.provenance.source.kind === 'file'
            ? added.record.provenance.source.format
            : 'cube',
        contract: expect.objectContaining({
          role: added.record.identity.contract.role,
          input_gamut: added.record.identity.contract.input.gamut,
        }),
      })
    }
  })

  it('names the format of an untagged LUMIX cube, which its name cannot show', async () => {
    const looks = await library()
    const added = await looks.add({
      bytes: cube([], 5),
      filename: 'card.cube',
      format: 'lumix-cube',
      contract: {
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
    if (added.kind !== 'stored')
      throw new Error(
        added.kind === 'refused' ? added.refusal.message : added.kind,
      )
    expect(await looks.exportLook(added.record.look_sha256)).toMatchObject({
      source: { filename: 'card.cube' },
      format: 'lumix-cube',
    })
  })

  it('refuses a supplied contract it cannot apply, a mismatched catalog digest, and stores no second source', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    expect(
      await looks.add({
        bytes,
        filename: 'vlog.cube',
        contract: { role: 'display-look' },
      }),
    ).toMatchObject({ kind: 'refused', refusal: { code: 'contract-invalid' } })
    expect(
      await looks.add({
        bytes,
        filename: 'vlog.cube',
        contract: vlogContract(),
        source: {
          kind: 'catalog',
          catalog_url: null,
          entry_url: 'https://example.com/entry.json',
          entry_id: 'vlog',
          entry_version: '1',
          asset_sha256: '0'.repeat(64),
          license: 'CC0-1.0',
        },
      }),
    ).toMatchObject({ kind: 'refused', refusal: { code: 'source-mismatch' } })
    expect(await rawKeys(factory, 'looks')).toEqual([])
    const first = await stored(looks, cube(metadata), 'display.cube')
    await looks.add({
      bytes: cube([...metadata, '# a comment']),
      filename: 'copy.cube',
    })
    expect(await rawKeys(factory, 'sources')).toEqual([sourceOf(first)])
  })

  it("lists a missing source as damage, and exports a newer record's bytes without a contract", async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    const record = await stored(looks, cube(metadata), 'd.cube')
    await writeRaw(factory, 'sources', sourceOf(record), undefined)
    expect(await looks.list()).toEqual([
      expect.objectContaining({
        state: 'damaged',
        issue: 'The source bytes are missing.',
        sourceAvailable: false,
      }),
    ])
    const newer = await stored(looks, cube(metadata), 'd.cube')
    await writeRaw(factory, 'looks', newer.look_sha256, {
      record: { ...newer, schema: 'lumaforge.look.v2' },
      added_at: 0,
    })
    expect(await looks.exportLook(newer.look_sha256)).toMatchObject({
      source: { filename: 'd.cube' },
      contract: null,
    })
  })

  it("exports each look under its own record's name when looks share bytes", async () => {
    const looks = await library()
    const bytes = cube(['TITLE "V-Log to Rec709"'])
    const first = await looks.add({
      bytes,
      filename: 'first.cube',
      contract: vlogContract('bt709'),
    })
    const second = await looks.add({
      bytes,
      filename: 'second.cube',
      contract: vlogContract('srgb'),
    })
    if (first.kind !== 'stored' || second.kind !== 'stored')
      throw new Error('store')
    expect(await looks.exportLook(second.record.look_sha256)).toMatchObject({
      source: { filename: 'second.cube' },
    })
  })

  it('stops the worker engine it started when it closes', async () => {
    const dispose = vi.fn()
    const engine = { ...createLookEngine(), dispose }
    const client = await import('./look-engine-client')
    vi.spyOn(client, 'createWorkerLookEngine').mockReturnValue(engine)
    const opening = await openLookLibrary({ indexedDB: new IDBFactory() })
    if (opening.kind !== 'open') throw new Error(opening.kind)
    opening.library.close()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('refuses a full store in plain terms and writes nothing', async () => {
    const factory = new IDBFactory()
    const looks = await library(factory)
    // A request that fails when it runs, as an engine reports a full origin.
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
      this: IDBObjectStore,
    ) {
      return (
        this.transaction as unknown as {
          _execRequestAsync: (options: object) => IDBRequest
        }
      )._execRequestAsync({
        operation: () => {
          throw new DOMException(
            'The quota has been exceeded.',
            'QuotaExceededError',
          )
        },
        source: this,
      })
    })
    expect(
      await looks.add({ bytes: cube(metadata), filename: 'display.cube' }),
    ).toEqual({ kind: 'quota-exceeded' })
    expect(await rawKeys(factory, 'looks')).toEqual([])
    expect(await rawKeys(factory, 'sources')).toEqual([])
  })

  it('tells other tabs about changes, closes when a newer tab upgrades, and refuses a newer database', async () => {
    const factory = new IDBFactory()
    const first = await library(factory)
    const reasons: string[] = []
    const second = await library(factory, {
      onClosed: (reason) => reasons.push(reason),
    })
    let heard = 0
    second.subscribe(() => heard++)
    await first.add({ bytes: cube(metadata), filename: 'display.cube' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heard).toBe(1)
    const upgrade = factory.open(
      LOOK_LIBRARY_DATABASE,
      LOOK_LIBRARY_VERSION + 1,
    )
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      upgrade.onsuccess = () => resolve(upgrade.result)
      upgrade.onerror = () => reject(upgrade.error)
    })
    expect(reasons).toEqual(['version-change'])
    upgraded.close()
    expect(
      await openLookLibrary({ engine: createLookEngine(), indexedDB: factory }),
    ).toEqual({ kind: 'needs-newer' })
    expect((await openLookLibrary({ engine: createLookEngine() })).kind).toBe(
      'unavailable',
    )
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
