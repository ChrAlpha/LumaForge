import type {
  ContractFile,
  IngestRefusal,
  LookFidelityReport,
  LookFileFormat,
} from '@lumaforge/look-compiler'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import {
  lookSourceSha256,
  parseLookRecord,
} from '@lumaforge/render-engine/manifest'

import type {
  IngestRequest,
  IngestResult,
  LookEngine,
  RebuildResult,
  SourceLook,
  StoredSourceBytes,
} from './look-engine'
import { createWorkerLookEngine } from './look-engine-client'

/**
 * The browser look library: the `lumaforge.look.v1` records `lmfg` writes,
 * their original source bytes, and, as `lmfg` keeps them, the fidelity
 * reports compiles made, the artifacts the user took and the LUMIX card
 * names claimed for them, in one IndexedDB database. This is deployed user data; its reader stays while the data can
 * exist. A change to what the stores hold bumps the version, and an upgrade
 * adds what an older version lacks.
 */
export const LOOK_LIBRARY_DATABASE = 'lumaforge-looks'
export const LOOK_LIBRARY_VERSION = 3
/** Every tab with the library open relists when another tab changes it. */
export const LOOK_LIBRARY_CHANNEL = 'lumaforge-looks'

const LOOKS = 'looks'
const SOURCES = 'sources'
const REPORTS = 'reports'
const COMPILATIONS = 'compilations'
/** Canonical LUMIX card name -> the artifact SHA-256 that claimed it. */
const CARD_NAMES = 'card_names'
/** The `compilations` indexes: by the look compiled, and by the artifact. */
const BY_LOOK = 'look'

/** A `looks` value, keyed by `look_sha256`. The record is read back through `parseLookRecord`. */
interface StoredLook {
  readonly record: unknown
  readonly added_at: number
}

/** A `sources` value, keyed by the bytes' SHA-256: the bytes and the name and format they were read under. */
interface StoredSource {
  readonly filename: string
  readonly format: LookFileFormat
  readonly bytes: ArrayBuffer
}

/** A `reports` value, keyed by `report_sha256`: a `lumaforge.look-fidelity.v1` report. */
interface StoredReport {
  readonly report: unknown
  readonly added_at: number
}

/**
 * An artifact the user took from a compile, with the report it was taken
 * under: the browser's record of `lmfg`'s accepted compilation. A
 * `compilations` value, keyed by `<artifact_sha256>:<report_sha256>`.
 */
export interface Compilation {
  readonly artifact_sha256: string
  readonly report_sha256: string
  readonly look_sha256: string
  readonly target_id: string
  /** The name the artifact was delivered under. */
  readonly filename: string
  readonly accepted_at: number
}

/**
 * An artifact taken from a look, with the report it was taken under as the
 * library stores it: a verifier reads the report back before comparing.
 */
export interface TakenArtifact extends Compilation {
  readonly report: unknown
}

/** A stored record as this build reads it. */
type Classified =
  | { readonly state: 'ok'; readonly record: LookRecord }
  /** An object this build cannot read: a newer build may have written it. */
  | { readonly state: 'needs-newer' }
  | { readonly state: 'damaged'; readonly issue: string }

/**
 * A record that is not an object is damage. Any other record this build
 * cannot read may come from a newer build, whose grammar this one cannot
 * know, so it is kept and never offered for removal.
 */
function classify(value: unknown): Classified {
  if (!isFields(value))
    return { state: 'damaged', issue: 'The stored record is not a record.' }
  const parsed = parseLookRecord(value)
  return parsed.ok
    ? { state: 'ok', record: parsed.record }
    : { state: 'needs-newer' }
}

export type LibraryEntry = {
  readonly lookSha256: string
  /** The stored title, when the record holds one. */
  readonly title: string | null
} & (
  | {
      readonly state: 'ok'
      readonly record: LookRecord
      readonly addedAt: number
    }
  | {
      readonly state: 'damaged'
      readonly issue: string
      /** The record, when it is readable but its look is not. */
      readonly record: LookRecord | null
      /** Whether the source bytes are still there to export. */
      readonly sourceAvailable: boolean
    }
  | {
      /** A record this build cannot read; it is kept and never removed here. */
      readonly state: 'needs-newer'
      readonly sourceAvailable: boolean
    }
)

/**
 * What the library holds for a look after an add: it stored it, already held
 * it from these bytes, holds it from other bytes (the first record stays),
 * stored the missing bytes of the record it held, or could store nothing.
 */
export type StorageStatus =
  'stored' | 'same-source' | 'different-source' | 'repaired' | 'quota-exceeded'

/**
 * The look the given bytes resolve to, its record naming them as its source,
 * and what the library holds for it now; or why the bytes are not a look.
 */
export type AddOutcome =
  | (SourceLook & {
      readonly status: StorageStatus
      /**
       * The source the library holds for this look now: these bytes, or the
       * ones its first record named; null when nothing was stored.
       */
      readonly heldSourceSha256: string | null
      /**
       * For a replace: the look it replaces was removed, or stays because
       * artifacts were compiled from it; null when nothing was replaced.
       */
      readonly replaced: 'removed' | 'compiled' | null
    })
  | Exclude<IngestResult, { kind: 'look' }>

export type OpenOutcome =
  /** The rebuilt look with the source bytes it was rebuilt from. */
  | (Extract<RebuildResult, { kind: 'look' }> & {
      readonly source: StoredSourceBytes
    })
  | Extract<RebuildResult, { kind: 'refused' }>
  | { readonly kind: 'damaged'; readonly issue: string }
  | { readonly kind: 'needs-newer' }
  | { readonly kind: 'missing' }

export type RemoveOutcome =
  | { readonly kind: 'removed' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'needs-newer' }

export interface LookExport {
  readonly source: { readonly filename: string; readonly bytes: Uint8Array }
  /**
   * The format to read the source in. A file name shows it, except for an
   * untagged LUMIX cube, which `lmfg` reads with `--format lumix-cube`.
   */
  readonly format: LookFileFormat
  /** The contract to restate on import, when this build can read the record. */
  readonly contract: ContractFile | null
}

export interface LookLibrary {
  list: () => Promise<LibraryEntry[]>
  /** Resolve a source without storing it: contract trials and previews. */
  resolve: (request: IngestRequest) => Promise<IngestResult>
  /**
   * Resolve a source and store the look when it resolves. A source that
   * needs a contract, from bytes the library already holds a look from, is
   * answered with the newest such look.
   */
  add: (request: IngestRequest) => Promise<AddOutcome>
  /**
   * Store the look a source resolves to and remove the look it replaces (a
   * contract change), in one transaction. A look artifacts were compiled
   * from stays beside its replacement: its compilations name it.
   */
  replace: (
    replacedSha256: string,
    request: IngestRequest,
  ) => Promise<AddOutcome>
  open: (lookSha256: string) => Promise<OpenOutcome>
  remove: (lookSha256: string) => Promise<RemoveOutcome>
  exportLook: (lookSha256: string) => Promise<LookExport | null>
  /**
   * A look's record and source bytes as stored, for a compile that rebuilds
   * it itself; null unless this build reads the record and holds its source.
   */
  readLook: (
    lookSha256: string,
  ) => Promise<{ record: LookRecord; source: StoredSourceBytes } | null>
  /** Keep a report a compile made, once per digest. */
  storeReport: (report: LookFidelityReport) => Promise<void>
  /** Record an artifact the user took, under the report it was taken with. */
  recordCompilation: (
    compilation: Omit<Compilation, 'accepted_at'>,
  ) => Promise<void>
  /**
   * The artifacts taken from a look, each with the report it was taken
   * under, as `lmfg` reads a look's accepted compilations. A compilation
   * whose report the store does not hold is left out: nothing recorded
   * stands to compare against.
   */
  takenFrom: (lookSha256: string) => Promise<TakenArtifact[]>
  /**
   * Claim a LUMIX card name for an artifact, as `lmfg` claims one in its
   * workspace: true when the name is now this artifact's, false when
   * another artifact holds it. A claim is never released.
   */
  claimCardName: (filename: string, artifactSha256: string) => Promise<boolean>
  /** Called after any change, in this tab or another. */
  subscribe: (listener: () => void) => () => void
  close: () => void
}

export type LibraryOpening =
  | { readonly kind: 'open'; readonly library: LookLibrary }
  /** The database was written by a newer build; this one must not touch it. */
  | { readonly kind: 'needs-newer' }
  | { readonly kind: 'unavailable'; readonly message: string }

export interface OpenLookLibraryOptions {
  /** The ingest rules; the library starts and owns a worker for them when absent. */
  readonly engine?: LookEngine
  readonly indexedDB?: IDBFactory
  /**
   * The connection closed under the page: a newer tab upgraded the database
   * (`version-change`), or the browser closed it (`closed`, for example when
   * site data is cleared). The page should reload.
   */
  readonly onClosed?: (reason: 'version-change' | 'closed') => void
}

function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** A transaction's outcome: it commits, or it aborts with its error. */
function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException('Aborted', 'AbortError'))
  })
}

function abortQuietly(transaction: IDBTransaction) {
  try {
    transaction.abort()
  } catch {
    // Already committed or aborted.
  }
}

function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError'
}

function isFields(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The title a stored value holds, read without trusting the rest of it. */
function storedTitle(value: unknown): string | null {
  return isFields(value) && typeof value.title === 'string' ? value.title : null
}

/** The source digest a stored value names, read without trusting the rest of it. */
function storedSourceSha256(value: unknown): string | null {
  if (!isFields(value) || !isFields(value.provenance)) return null
  const source = value.provenance.source
  if (!isFields(source)) return null
  const digest = source.kind === 'catalog' ? source.asset_sha256 : source.sha256
  return typeof digest === 'string' ? digest : null
}

const FORMAT_EXTENSIONS: Record<LookFileFormat, string> = {
  cube: '.cube',
  'lumix-cube': '.cube',
  'adobe-xmp': '.xmp',
  recipe: '.json',
}

/**
 * The name a source is exported under: the file's own name, else the stored
 * one, ending in its format's extension so `lmfg` reads it in that format.
 */
function exportFilename(stored: StoredSource, record: LookRecord | null) {
  const name =
    record?.provenance.source.kind === 'file'
      ? record.provenance.source.filename
      : stored.filename
  const extension = FORMAT_EXTENSIONS[stored.format]
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`
}

export async function openLookLibrary(
  options: OpenLookLibraryOptions = {},
): Promise<LibraryOpening> {
  const factory = options.indexedDB ?? globalThis.indexedDB
  if (!factory)
    return { kind: 'unavailable', message: 'This browser has no IndexedDB.' }
  let db: IDBDatabase
  try {
    const opening = factory.open(LOOK_LIBRARY_DATABASE, LOOK_LIBRARY_VERSION)
    opening.onupgradeneeded = () => {
      const upgrading = opening.result
      if (!upgrading.objectStoreNames.contains(LOOKS))
        upgrading.createObjectStore(LOOKS)
      if (!upgrading.objectStoreNames.contains(SOURCES))
        upgrading.createObjectStore(SOURCES)
      if (!upgrading.objectStoreNames.contains(REPORTS))
        upgrading.createObjectStore(REPORTS)
      if (!upgrading.objectStoreNames.contains(COMPILATIONS)) {
        const compilations = upgrading.createObjectStore(COMPILATIONS)
        compilations.createIndex(BY_LOOK, 'look_sha256')
        compilations.createIndex('artifact', 'artifact_sha256')
      }
      if (!upgrading.objectStoreNames.contains(CARD_NAMES))
        upgrading.createObjectStore(CARD_NAMES)
    }
    db = await requested(opening)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'VersionError')
      return { kind: 'needs-newer' }
    return {
      kind: 'unavailable',
      message: error instanceof Error ? error.message : String(error),
    }
  }

  const engine = options.engine ?? createWorkerLookEngine()
  const ownsEngine = !options.engine
  const listeners = new Set<() => void>()
  /** Looks whose rebuild was refused in this session. */
  const refused = new Map<string, IngestRefusal>()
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

  let closed = false
  const shutDown = () => {
    if (closed) return
    closed = true
    channel?.close()
    listeners.clear()
    if (ownsEngine) engine.dispose()
    db.close()
  }
  // Closed under the page (a newer tab's upgrade, or the browser), the
  // library tells its listeners once more: their next listing finds it gone
  // rather than showing looks it can no longer reach.
  const closedUnderPage = (reason: 'version-change' | 'closed') => {
    const notify = [...listeners]
    shutDown()
    options.onClosed?.(reason)
    for (const listener of notify) listener()
  }
  db.onversionchange = () => closedUnderPage('version-change')
  db.onclose = () => closedUnderPage('closed')

  /** One record and its source, read in one transaction. */
  async function readPair(lookSha256: string) {
    const transaction = db.transaction([LOOKS, SOURCES])
    const stored = (await requested(
      transaction.objectStore(LOOKS).get(lookSha256),
    )) as StoredLook | undefined
    if (!stored) return null
    const sourceSha256 = storedSourceSha256(stored.record)
    const source =
      sourceSha256 === null
        ? undefined
        : ((await requested(
            transaction.objectStore(SOURCES).get(sourceSha256),
          )) as StoredSource | undefined)
    return { stored, source }
  }

  /**
   * Write a resolved look and its source in one transaction, and remove the
   * record it replaces, unless this build cannot read that record or
   * artifacts were compiled from it. A look the library holds from other
   * bytes keeps its first record, unless the write replaces that very look
   * (Keep of a renamed recipe): then this record and source take its place.
   * A replace removes the record it replaces only when it writes a record of
   * its own: a look the library already keeps, from any bytes, leaves both
   * as they were. A source stays while any other record uses it, or might.
   */
  async function store(
    resolved: SourceLook,
    request: IngestRequest,
    replacedSha256?: string,
  ): Promise<AddOutcome> {
    const { record, format } = resolved
    const sourceSha256 = lookSourceSha256(record.provenance.source)
    const rewrites = replacedSha256 === record.look_sha256
    const replacing =
      replacedSha256 !== undefined && !rewrites ? replacedSha256 : undefined
    const transaction = db.transaction(
      [LOOKS, SOURCES, COMPILATIONS],
      'readwrite',
    )
    const looks = transaction.objectStore(LOOKS)
    const sources = transaction.objectStore(SOURCES)
    const outcome = completed(transaction)
    outcome.catch(() => {})
    try {
      const [existing, storedSource, replaced, compiledFrom] =
        await Promise.all([
          requested(looks.get(record.look_sha256)) as Promise<
            StoredLook | undefined
          >,
          requested(sources.getKey(sourceSha256)),
          replacing === undefined
            ? undefined
            : (requested(looks.get(replacing)) as Promise<
                StoredLook | undefined
              >),
          replacing === undefined
            ? 0
            : requested(
                transaction
                  .objectStore(COMPILATIONS)
                  .index(BY_LOOK)
                  .count(replacing),
              ),
        ])
      const existingSource = existing
        ? storedSourceSha256(existing.record)
        : null
      let status: Exclude<StorageStatus, 'quota-exceeded'>
      if (!existing) status = 'stored'
      else if (classify(existing.record).state !== 'ok')
        status = 'different-source'
      else if (existingSource !== sourceSha256)
        // A record already holds this look; the first one stays unless this
        // write replaces it.
        status = rewrites ? 'stored' : 'different-source'
      else status = storedSource === undefined ? 'repaired' : 'same-source'
      if (status === 'stored')
        looks.put(
          {
            record,
            added_at: existing?.added_at ?? Date.now(),
          } satisfies StoredLook,
          record.look_sha256,
        )
      if (
        (status === 'stored' || status === 'repaired') &&
        storedSource === undefined
      )
        sources.put(
          {
            filename: request.filename,
            format,
            bytes: request.bytes.slice().buffer,
          } satisfies StoredSource,
          sourceSha256,
        )
      // A source no remaining record uses, or might, goes.
      const dropUnshared = async (digest: string | null) => {
        if (digest === null || digest === sourceSha256) return
        const remaining = (await requested(looks.getAll())) as StoredLook[]
        const shared = remaining.some((value) => {
          const used = storedSourceSha256(value.record)
          return used === null || used === digest
        })
        if (!shared) sources.delete(digest)
      }
      const removes =
        !existing &&
        replacing !== undefined &&
        replaced !== undefined &&
        classify(replaced.record).state !== 'needs-newer' &&
        compiledFrom === 0
      if (removes) {
        looks.delete(replacing)
        await dropUnshared(storedSourceSha256(replaced.record))
      }
      if (existing && status === 'stored') await dropUnshared(existingSource)
      await outcome
      if (status === 'stored' || status === 'repaired')
        refused.delete(record.look_sha256)
      if (removes) refused.delete(replacing)
      if (status === 'stored' || status === 'repaired' || removes) changed()
      return {
        ...resolved,
        status,
        heldSourceSha256:
          status === 'different-source' ? existingSource : sourceSha256,
        replaced: removes
          ? 'removed'
          : !existing && replacing !== undefined && compiledFrom > 0
            ? 'compiled'
            : null,
      }
    } catch (error) {
      abortQuietly(transaction)
      await outcome.catch(() => {})
      if (isQuotaError(error))
        return {
          ...resolved,
          status: 'quota-exceeded',
          heldSourceSha256: null,
          replaced: null,
        }
      throw error
    }
  }

  /** The newest look this build can read that was resolved from the given bytes, rebuilt. */
  async function newestFromSource(
    sourceSha256: string,
  ): Promise<OpenOutcome | null> {
    const transaction = db.transaction(LOOKS)
    const looks = transaction.objectStore(LOOKS)
    const [keys, values] = await Promise.all([
      requested(looks.getAllKeys()),
      requested(looks.getAll()) as Promise<StoredLook[]>,
    ])
    let newest: { lookSha256: string; addedAt: number } | null = null
    for (const [index, key] of keys.entries()) {
      const value = values[index]
      const classified = classify(value.record)
      if (
        classified.state === 'ok' &&
        classified.record.look_sha256 === String(key) &&
        lookSourceSha256(classified.record.provenance.source) ===
          sourceSha256 &&
        (newest === null || value.added_at > newest.addedAt)
      )
        newest = { lookSha256: String(key), addedAt: value.added_at }
    }
    return newest && library.open(newest.lookSha256)
  }

  const library: LookLibrary = {
    async list() {
      if (closed) throw new Error('The look library closed.')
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
        const value = values[index]?.record
        const title = storedTitle(value)
        const sourceSha256 = storedSourceSha256(value)
        const sourceAvailable =
          sourceSha256 !== null && present.has(sourceSha256)
        const classified = classify(value)
        if (classified.state === 'needs-newer')
          return { state: 'needs-newer', lookSha256, title, sourceAvailable }
        if (classified.state === 'damaged')
          return {
            state: 'damaged',
            lookSha256,
            title,
            issue: classified.issue,
            record: null,
            sourceAvailable,
          }
        const { record } = classified
        const issue =
          record.look_sha256 !== lookSha256
            ? 'The record is stored under another look.'
            : !sourceAvailable
              ? 'The source bytes are missing.'
              : refused.get(lookSha256)?.message
        if (issue)
          return {
            state: 'damaged',
            lookSha256,
            title,
            issue,
            record,
            sourceAvailable,
          }
        return {
          state: 'ok',
          lookSha256,
          title,
          record,
          addedAt: values[index].added_at,
        }
      })
    },

    resolve(request) {
      return engine.ingest(request)
    },

    async add(request) {
      const result = await engine.ingest(request)
      if (result.kind === 'look') return store(result, request)
      if (result.kind === 'unconfirmed' && !request.contract) {
        const held = await newestFromSource(result.inspection.sha256)
        if (held?.kind === 'look')
          return {
            ...held,
            status: 'same-source',
            heldSourceSha256: result.inspection.sha256,
            replaced: null,
          }
      }
      return result
    },

    async replace(replacedSha256, request) {
      const result = await engine.ingest(request)
      return result.kind === 'look'
        ? store(result, request, replacedSha256)
        : result
    },

    async open(lookSha256) {
      const pair = await readPair(lookSha256)
      if (!pair) return { kind: 'missing' }
      const classified = classify(pair.stored.record)
      if (classified.state === 'needs-newer') return { kind: 'needs-newer' }
      if (classified.state === 'damaged')
        return { kind: 'damaged', issue: classified.issue }
      if (!pair.source)
        return { kind: 'damaged', issue: 'The source bytes are missing.' }
      const source: StoredSourceBytes = {
        filename: pair.source.filename,
        format: pair.source.format,
        bytes: new Uint8Array(pair.source.bytes),
      }
      const result = await engine.rebuild(classified.record, source)
      if (result.kind === 'refused') {
        refused.set(lookSha256, result.refusal)
        return result
      }
      refused.delete(lookSha256)
      return { ...result, source }
    },

    async remove(lookSha256) {
      const transaction = db.transaction([LOOKS, SOURCES], 'readwrite')
      const outcome = completed(transaction)
      outcome.catch(() => {})
      const looks = transaction.objectStore(LOOKS)
      const [keys, values] = await Promise.all([
        requested(looks.getAllKeys()),
        requested(looks.getAll()) as Promise<StoredLook[]>,
      ])
      const index = keys.findIndex((key) => String(key) === lookSha256)
      if (index === -1) {
        await outcome
        return { kind: 'missing' }
      }
      const target = values[index].record
      if (classify(target).state === 'needs-newer') {
        await outcome
        return { kind: 'needs-newer' }
      }
      looks.delete(lookSha256)
      const sourceSha256 = storedSourceSha256(target)
      // Keep the bytes while another record uses them, or might: a record
      // whose source this build cannot read is assumed to.
      const shared = values.some((value, other) => {
        if (other === index) return false
        const digest = storedSourceSha256(value.record)
        return digest === null || digest === sourceSha256
      })
      if (sourceSha256 !== null && !shared)
        transaction.objectStore(SOURCES).delete(sourceSha256)
      await outcome
      refused.delete(lookSha256)
      changed()
      return { kind: 'removed' }
    },

    async exportLook(lookSha256) {
      const pair = await readPair(lookSha256)
      if (!pair?.source) return null
      const classified = classify(pair.stored.record)
      const record = classified.state === 'ok' ? classified.record : null
      return {
        source: {
          filename: exportFilename(pair.source, record),
          bytes: new Uint8Array(pair.source.bytes),
        },
        format: pair.source.format,
        // The codec runs with the ingest rules, off the page's thread.
        contract:
          record && (await engine.contractFile(record.identity.contract)),
      }
    },

    async readLook(lookSha256) {
      const pair = await readPair(lookSha256)
      if (!pair?.source) return null
      const classified = classify(pair.stored.record)
      if (classified.state !== 'ok') return null
      return {
        record: classified.record,
        source: {
          filename: pair.source.filename,
          format: pair.source.format,
          bytes: new Uint8Array(pair.source.bytes),
        },
      }
    },

    async storeReport(report) {
      const transaction = db.transaction(REPORTS, 'readwrite')
      const outcome = completed(transaction)
      const reports = transaction.objectStore(REPORTS)
      // A digest names one report: the first copy stays.
      if ((await requested(reports.getKey(report.report_sha256))) === undefined)
        reports.put(
          { report, added_at: Date.now() } satisfies StoredReport,
          report.report_sha256,
        )
      await outcome
    },

    async recordCompilation(compilation) {
      const transaction = db.transaction(COMPILATIONS, 'readwrite')
      const outcome = completed(transaction)
      transaction
        .objectStore(COMPILATIONS)
        .put(
          { ...compilation, accepted_at: Date.now() } satisfies Compilation,
          `${compilation.artifact_sha256}:${compilation.report_sha256}`,
        )
      await outcome
      changed()
    },

    async takenFrom(lookSha256) {
      const transaction = db.transaction([COMPILATIONS, REPORTS])
      const compilations = (await requested(
        transaction.objectStore(COMPILATIONS).index(BY_LOOK).getAll(lookSha256),
      )) as Compilation[]
      const reports = transaction.objectStore(REPORTS)
      const taken = await Promise.all(
        compilations.map(async (compilation) => {
          const stored = (await requested(
            reports.get(compilation.report_sha256),
          )) as StoredReport | undefined
          return stored && { ...compilation, report: stored.report }
        }),
      )
      return taken.filter((entry) => entry !== undefined)
    },

    async claimCardName(filename, artifactSha256) {
      const transaction = db.transaction(CARD_NAMES, 'readwrite')
      const outcome = completed(transaction)
      const names = transaction.objectStore(CARD_NAMES)
      const held = (await requested(names.get(filename))) as string | undefined
      if (held === undefined) names.put(artifactSha256, filename)
      await outcome
      return held === undefined || held === artifactSha256
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    close: shutDown,
  }
  return { kind: 'open', library }
}

/** Ask the browser to keep the library through storage pressure, and report its answer. */
export async function requestLibraryPersistence(): Promise<
  'granted' | 'denied' | 'unavailable'
> {
  const storage = globalThis.navigator?.storage
  if (!storage?.persist) return 'unavailable'
  return (await storage.persist()) ? 'granted' : 'denied'
}
