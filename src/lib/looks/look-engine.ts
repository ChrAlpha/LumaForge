import type {
  IngestRefusal,
  LookFileFormat,
  LookSourceInspection,
  ParsedLookSource,
} from '@lumaforge/look-compiler'
import {
  inspectLookSource,
  lookFileFormat,
  parseLookSource,
  rebuildLook,
  resolveLookSource,
} from '@lumaforge/look-compiler'
import type {
  Look,
  UncheckedContractSelection,
} from '@lumaforge/luma-color-runtime'
import type { LookRecord, LookSource } from '@lumaforge/render-engine/manifest'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

/** A look source to ingest, with what its reader declares about it. */
export interface IngestRequest {
  readonly bytes: Uint8Array
  readonly filename: string
  readonly format?: string
  readonly contract?: UncheckedContractSelection
  /** The source to record for a look kept from a catalog entry. */
  readonly source?: LookSource
}

/** Stored source bytes, with the format a catalog asset was stored in. */
export interface StoredSourceBytes {
  readonly bytes: Uint8Array
  readonly filename: string
  readonly format?: LookFileFormat
}

export type IngestResult =
  | {
      readonly kind: 'look'
      readonly look: Look
      readonly record: LookRecord
      /** The format the source was read in. */
      readonly format: LookFileFormat
    }
  | { readonly kind: 'unconfirmed'; readonly inspection: LookSourceInspection }
  | { readonly kind: 'refused'; readonly refusal: IngestRefusal }

export type RebuildResult =
  | { readonly kind: 'look'; readonly look: Look; readonly record: LookRecord }
  | { readonly kind: 'refused'; readonly refusal: IngestRefusal }

/** What the library needs from the ingest rules, wherever they run. */
export interface LookEngine {
  ingest: (request: IngestRequest) => Promise<IngestResult>
  rebuild: (
    record: LookRecord,
    source: StoredSourceBytes,
  ) => Promise<RebuildResult>
  /** Release what the engine holds (its worker and its parses). */
  dispose: () => void
}

/** Parses kept for contract trials: a user tries contracts on one source. */
const PARSE_CACHE_SIZE = 4

/**
 * The ingest rules in this thread, hashing and parsing the bytes they are
 * given. A source is parsed once and resolved under every contract the user
 * tries; the cache holds the latest parses.
 */
export function createLookEngine(): LookEngine {
  const parses = new Map<string, ParsedLookSource>()

  async function parse(request: IngestRequest) {
    const format = lookFileFormat(request.filename, {
      declared: request.format,
      prefix: request.bytes,
    })
    if (!format.ok) return format
    const sha256 = sha256Hex(request.bytes)
    const key = `${sha256}:${format.value}:${request.filename}`
    const cached = parses.get(key)
    if (cached) {
      parses.delete(key)
      parses.set(key, cached)
      return { ok: true as const, value: cached }
    }
    const parsed = await parseLookSource(
      { filename: request.filename, sha256, bytes: request.bytes },
      format.value,
    )
    if (!parsed.ok) return parsed
    parses.set(key, parsed.value)
    if (parses.size > PARSE_CACHE_SIZE)
      parses.delete(parses.keys().next().value!)
    return parsed
  }

  return {
    async ingest(request) {
      const parsed = await parse(request)
      if (!parsed.ok) return { kind: 'refused', refusal: parsed.refusal }
      // A catalog source names the asset digest it was verified against.
      if (
        request.source?.kind === 'catalog' &&
        request.source.asset_sha256 !== parsed.value.sha256
      )
        return {
          kind: 'refused',
          refusal: {
            code: 'source-mismatch',
            message: 'The catalog asset digest does not match these bytes.',
            expectedSha256: request.source.asset_sha256,
            actualSha256: parsed.value.sha256,
          },
        }
      const resolved = resolveLookSource(parsed.value, {
        contract: request.contract,
        source: request.source,
      })
      if (resolved.ok)
        return {
          kind: 'look',
          ...resolved.value,
          format: parsed.value.format,
        }
      // A source whose own contract is missing or refused waits for the
      // user's choice; a supplied contract's refusal is the answer.
      if (!request.contract && resolved.refusal.code !== 'parse-failed') {
        const inspected = inspectLookSource(parsed.value)
        if (inspected.ok)
          return { kind: 'unconfirmed', inspection: inspected.value }
      }
      return { kind: 'refused', refusal: resolved.refusal }
    },
    async rebuild(record, source) {
      const rebuilt = await rebuildLook(
        record,
        {
          filename: source.filename,
          sha256: sha256Hex(source.bytes),
          bytes: source.bytes,
        },
        { format: source.format },
      )
      return rebuilt.ok
        ? { kind: 'look', look: rebuilt.value.look, record }
        : { kind: 'refused', refusal: rebuilt.refusal }
    },
    dispose() {
      parses.clear()
    },
  }
}
