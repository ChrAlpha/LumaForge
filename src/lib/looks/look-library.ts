import type {
  ContractFile,
  IngestRefusal,
  LookSourceInspection,
} from '@lumaforge/look-compiler'
import { lookContractFile } from '@lumaforge/look-compiler'
import type {
  Look,
  UncheckedContractSelection,
} from '@lumaforge/luma-color-runtime'
import type { LookRecord, LookSource } from '@lumaforge/render-engine/manifest'
import {
  lookSourceSha256,
  parseLookRecord,
  sha256Hex,
} from '@lumaforge/render-engine/manifest'

import type { LookEngine } from './look-engine'

/**
 * The browser look library: the `lumaforge.look.v1` records `lmfg` writes and
 * their original source bytes, in one IndexedDB database. This is deployed
 * user data; its reader stays while the data can exist. A change to what the
 * stores hold bumps the version.
 */
export const LOOK_LIBRARY_DATABASE = 'lumaforge-looks'
export const LOOK_LIBRARY_VERSION = 1
/** Every tab with the library open relists when another tab changes it. */
export const LOOK_LIBRARY_CHANNEL = 'lumaforge-looks'

const LOOKS = 'looks'
const SOURCES = 'sources'

/** A `looks` value, keyed by `look_sha256`. The record is read back through `parseLookRecord`. */
interface StoredLook {
  readonly record: unknown
  readonly added_at: number
}

/** A `sources` value, keyed by the bytes' SHA-256. */
interface StoredSource {
  readonly filename: string
  readonly bytes: ArrayBuffer
}

export type LibraryEntry =
  | {
      readonly state: 'ok'
      readonly lookSha256: string
      readonly record: LookRecord
      readonly addedAt: number
    }
  | {
      readonly state: 'damaged'
      readonly lookSha256: string
      readonly issues: readonly string[]
      /** Whether the source bytes are still there to export. */
      readonly sourceAvailable: boolean
    }
  | {
      /** A record this build cannot read yet; it is kept, never offered for removal. */
      readonly state: 'needs-newer'
      readonly lookSha256: string
    }

export type AddOutcome =
  | {
      readonly kind: 'stored'
      readonly record: LookRecord
      readonly status:
        'stored' | 'same-source' | 'different-source' | 'repaired'
    }
  | { readonly kind: 'unconfirmed'; readonly inspection: LookSourceInspection }
  | { readonly kind: 'refused'; readonly refusal: IngestRefusal }
  | { readonly kind: 'quota-exceeded' }

export type OpenOutcome =
  | { readonly kind: 'look'; readonly look: Look; readonly record: LookRecord }
  | { readonly kind: 'refused'; readonly refusal: IngestRefusal }
  | { readonly kind: 'damaged'; readonly issues: readonly string[] }
  | { readonly kind: 'missing' }

export interface LookExport {
  readonly source: { readonly filename: string; readonly bytes: Uint8Array }
  readonly contract: ContractFile
}

export interface LookLibrary {
  list: () => Promise<LibraryEntry[]>
  add: (input: {
    bytes: Uint8Array
    filename: string
    format?: string
    contract?: UncheckedContractSelection
    source?: LookSource
  }) => Promise<AddOutcome>
  open: (lookSha256: string) => Promise<OpenOutcome>
  remove: (lookSha256: string) => Promise<void>
  exportLook: (lookSha256: string) => Promise<LookExport | null>
  /** Called after any change, in this tab or another. */
  subscribe: (listener: () => void) => () => void
  close: () => void
}

export interface OpenLookLibraryOptions {
  readonly engine: LookEngine
  readonly indexedDB?: IDBFactory
  /** A newer tab upgraded the database: this connection is closed and the page should reload. */
  readonly onVersionChange?: () => void
}

function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException('Aborted', 'AbortError'))
  })
}

function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError'
}

function isFields(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Fields whose unknown values a newer build may have written. */
const EXTENSIBLE_PATHS = new Set([
  'look.identity.operator.kind',
  'look.provenance.source.kind',
  'look.provenance.source.format',
])

type Classified =
  | { state: 'ok'; record: LookRecord }
  | { state: 'damaged'; issues: string[] }
  | { state: 'needs-newer' }

function classify(value: unknown): Classified {
  const parsed = parseLookRecord(value)
  if (parsed.ok) return { state: 'ok', record: parsed.record }
  const schema = isFields(value) ? value.schema : undefined
  const newerSchema =
    typeof schema === 'string' &&
    /^lumaforge\.look\.v\d+$/.test(schema) &&
    schema !== 'lumaforge.look.v1'
  if (
    newerSchema ||
    parsed.issues.every((issue) => EXTENSIBLE_PATHS.has(issue.path))
  )
    return { state: 'needs-newer' }
  return {
    state: 'damaged',
    issues: parsed.issues.map((issue) => `${issue.path}: ${issue.message}`),
  }
}

/** The source digest a stored value names, read without trusting the rest of it. */
function recordedSourceSha256(value: unknown): string | null {
  if (!isFields(value) || !isFields(value.provenance)) return null
  const source = value.provenance.source
  if (!isFields(source)) return null
  const digest = source.kind === 'catalog' ? source.asset_sha256 : source.sha256
  return typeof digest === 'string' ? digest : null
}

export async function openLookLibrary(
  options: OpenLookLibraryOptions,
): Promise<LookLibrary> {
  const factory = options.indexedDB ?? globalThis.indexedDB
  const opening = factory.open(LOOK_LIBRARY_DATABASE, LOOK_LIBRARY_VERSION)
  opening.onupgradeneeded = () => {
    const db = opening.result
    if (!db.objectStoreNames.contains(LOOKS)) db.createObjectStore(LOOKS)
    if (!db.objectStoreNames.contains(SOURCES)) db.createObjectStore(SOURCES)
  }
  const db = await requested(opening)
  db.onversionchange = () => {
    db.close()
    options.onVersionChange?.()
  }

  const listeners = new Set<() => void>()
  const notifyHere = () => {
    for (const listener of listeners) listener()
  }
  const channel =
    typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel(LOOK_LIBRARY_CHANNEL)
  if (channel) channel.onmessage = notifyHere
  const changed = () => {
    notifyHere()
    channel?.postMessage('changed')
  }

  async function readSource(sha256: string) {
    const stored = (await requested(
      db.transaction(SOURCES).objectStore(SOURCES).get(sha256),
    )) as StoredSource | undefined
    return stored
  }

  return {
    async list() {
      const transaction = db.transaction([LOOKS, SOURCES])
      const looks = transaction.objectStore(LOOKS)
      const [keys, values, sourceKeys] = await Promise.all([
        requested(looks.getAllKeys()),
        requested(looks.getAll()) as Promise<StoredLook[]>,
        requested(transaction.objectStore(SOURCES).getAllKeys()),
      ])
      const present = new Set(sourceKeys.map(String))
      return keys.map((key, index): LibraryEntry => {
        const lookSha256 = String(key)
        const stored = values[index]
        const classified = classify(stored?.record)
        const sourceSha256 = recordedSourceSha256(stored?.record)
        const sourceAvailable =
          sourceSha256 !== null && present.has(sourceSha256)
        if (classified.state === 'needs-newer')
          return { state: 'needs-newer', lookSha256 }
        if (classified.state === 'damaged')
          return {
            state: 'damaged',
            lookSha256,
            issues: classified.issues,
            sourceAvailable,
          }
        if (!sourceAvailable || classified.record.look_sha256 !== lookSha256)
          return {
            state: 'damaged',
            lookSha256,
            issues: [
              sourceAvailable
                ? 'The record is stored under another look.'
                : 'The source bytes are missing.',
            ],
            sourceAvailable,
          }
        return {
          state: 'ok',
          lookSha256,
          record: classified.record,
          addedAt: stored.added_at,
        }
      })
    },

    async add({ bytes, filename, format, contract, source }) {
      const sha256 = sha256Hex(bytes)
      const result = await options.engine.ingest({
        filename,
        sha256,
        bytes,
        format,
        contract,
        source,
      })
      if (result.kind !== 'look') return result
      const { record } = result
      const sourceSha256 = lookSourceSha256(record.provenance.source)
      const transaction = db.transaction([LOOKS, SOURCES], 'readwrite')
      const looks = transaction.objectStore(LOOKS)
      const sources = transaction.objectStore(SOURCES)
      try {
        const [existing, storedSource] = await Promise.all([
          requested(looks.get(record.look_sha256)) as Promise<
            StoredLook | undefined
          >,
          requested(sources.getKey(sourceSha256)),
        ])
        let status: 'stored' | 'same-source' | 'different-source' | 'repaired'
        if (!existing) {
          looks.put(
            { record, added_at: Date.now() } satisfies StoredLook,
            record.look_sha256,
          )
          status = 'stored'
        } else if (recordedSourceSha256(existing.record) !== sourceSha256) {
          status = 'different-source'
        } else {
          status = storedSource === undefined ? 'repaired' : 'same-source'
        }
        if (status !== 'different-source' && storedSource === undefined)
          sources.put(
            {
              filename,
              bytes: bytes.slice().buffer,
            } satisfies StoredSource,
            sourceSha256,
          )
        await completed(transaction)
        const stored = existing ? classify(existing.record) : undefined
        if (status !== 'same-source' && status !== 'different-source') changed()
        return {
          kind: 'stored',
          record: stored?.state === 'ok' ? stored.record : record,
          status,
        }
      } catch (error) {
        if (isQuotaError(error)) return { kind: 'quota-exceeded' }
        throw error
      }
    },

    async open(lookSha256) {
      const stored = (await requested(
        db.transaction(LOOKS).objectStore(LOOKS).get(lookSha256),
      )) as StoredLook | undefined
      if (!stored) return { kind: 'missing' }
      const classified = classify(stored.record)
      if (classified.state === 'needs-newer')
        return {
          kind: 'damaged',
          issues: ['This look needs a newer LumaForge.'],
        }
      if (classified.state === 'damaged')
        return { kind: 'damaged', issues: classified.issues }
      const sourceSha256 = lookSourceSha256(classified.record.provenance.source)
      const source = await readSource(sourceSha256)
      if (!source)
        return { kind: 'damaged', issues: ['The source bytes are missing.'] }
      const bytes = new Uint8Array(source.bytes)
      return options.engine.rebuild(classified.record, {
        filename: source.filename,
        sha256: sha256Hex(bytes),
        bytes,
      })
    },

    async remove(lookSha256) {
      const transaction = db.transaction([LOOKS, SOURCES], 'readwrite')
      const looks = transaction.objectStore(LOOKS)
      const [keys, values] = await Promise.all([
        requested(looks.getAllKeys()),
        requested(looks.getAll()) as Promise<StoredLook[]>,
      ])
      const index = keys.findIndex((key) => String(key) === lookSha256)
      if (index === -1) return
      const sourceSha256 = recordedSourceSha256(values[index].record)
      looks.delete(lookSha256)
      const shared = keys.some(
        (key, other) =>
          other !== index &&
          recordedSourceSha256(values[other].record) === sourceSha256,
      )
      if (sourceSha256 !== null && !shared)
        transaction.objectStore(SOURCES).delete(sourceSha256)
      await completed(transaction)
      changed()
    },

    async exportLook(lookSha256) {
      const stored = (await requested(
        db.transaction(LOOKS).objectStore(LOOKS).get(lookSha256),
      )) as StoredLook | undefined
      const classified = stored ? classify(stored.record) : undefined
      if (classified?.state !== 'ok') return null
      const source = await readSource(
        lookSourceSha256(classified.record.provenance.source),
      )
      if (!source) return null
      return {
        source: {
          filename: source.filename,
          bytes: new Uint8Array(source.bytes),
        },
        contract: lookContractFile(classified.record.identity.contract),
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    close() {
      channel?.close()
      listeners.clear()
      db.close()
    },
  }
}

/** Ask the browser to keep the library through storage pressure, and report its answer. */
export async function requestLibraryPersistence(): Promise<
  'granted' | 'denied' | 'unavailable'
> {
  const storage = globalThis.navigator?.storage
  if (!storage?.persist) return 'unavailable'
  return (await storage.persist()) ? 'granted' : 'denied'
}
