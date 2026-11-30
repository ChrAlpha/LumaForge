import type {
  IngestRefusal,
  LookSourceBytes,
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

/** A look source to ingest, with what its reader declares about it. */
export interface IngestRequest extends LookSourceBytes {
  readonly format?: string
  readonly contract?: UncheckedContractSelection
  /** The source to record for a look kept from a catalog entry. */
  readonly source?: LookSource
}

export type IngestResult =
  | { readonly kind: 'look'; readonly look: Look; readonly record: LookRecord }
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
    source: LookSourceBytes,
  ) => Promise<RebuildResult>
}

/** Parses kept for contract trials: a user tries contracts on one source. */
const PARSE_CACHE_SIZE = 4

/**
 * The ingest rules in this thread. A source is parsed once and resolved
 * under every contract the user tries; the cache holds the latest parses.
 */
export function createLookEngine(): LookEngine {
  const parses = new Map<string, ParsedLookSource>()

  async function parse(
    request: IngestRequest,
  ): Promise<
    | { ok: true; parsed: ParsedLookSource }
    | { ok: false; refusal: IngestRefusal }
  > {
    const format = lookFileFormat(request.filename, {
      declared: request.format,
      prefix: request.bytes,
    })
    if (!format.ok) return format
    const key = `${request.sha256}:${format.value}`
    const cached = parses.get(key)
    if (cached) {
      parses.delete(key)
      parses.set(key, cached)
      return { ok: true, parsed: cached }
    }
    const parsed = await parseLookSource(request, format.value)
    if (!parsed.ok) return parsed
    parses.set(key, parsed.value)
    if (parses.size > PARSE_CACHE_SIZE)
      parses.delete(parses.keys().next().value!)
    return { ok: true, parsed: parsed.value }
  }

  return {
    async ingest(request) {
      const parsed = await parse(request)
      if (!parsed.ok) return { kind: 'refused', refusal: parsed.refusal }
      const resolved = resolveLookSource(parsed.parsed, {
        contract: request.contract,
        source: request.source,
      })
      if (resolved.ok) return { kind: 'look', ...resolved.value }
      // A source whose own contract is missing or refused waits for the
      // user's choice; a supplied contract's refusal is the answer.
      if (!request.contract && resolved.refusal.code !== 'parse-failed') {
        const inspected = inspectLookSource(parsed.parsed)
        if (inspected.ok)
          return { kind: 'unconfirmed', inspection: inspected.value }
      }
      return { kind: 'refused', refusal: resolved.refusal }
    },
    async rebuild(record, source) {
      const rebuilt = await rebuildLook(record, source)
      return rebuilt.ok
        ? { kind: 'look', look: rebuilt.value.look, record }
        : { kind: 'refused', refusal: rebuilt.refusal }
    },
  }
}
