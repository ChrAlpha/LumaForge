import type {
  ContractFile,
  IngestRefusal,
  LookFileFormat,
  LookSourceInspection,
  ParsedLookSource,
} from '@lumaforge/look-compiler'
import {
  inspectLookSource,
  lookContractFile,
  lookFileFormat,
  parseLookSource,
  rebuildLook,
  resolveLookSource,
} from '@lumaforge/look-compiler'
import type {
  Look,
  LookContract,
  LUTContractResolution,
  StoredLUTContractSelection,
  UncheckedContractSelection,
} from '@lumaforge/luma-color-runtime'
import type { LookRecord, LookSource } from '@lumaforge/render-engine/manifest'
import { sourceContentIdFromBytes } from '@lumaforge/render-engine/manifest'

import { contractChoiceKey } from '~/lib/lut/profile-resolution'

/** A look source to ingest, with what its reader declares about it. */
export interface IngestRequest {
  readonly bytes: Uint8Array
  readonly filename: string
  readonly format?: string
  readonly contract?: UncheckedContractSelection
  /** The source to record for a look kept from a catalog entry. */
  readonly source?: LookSource
  /** Who chose a catalog entry's contract: its catalog, or the user. */
  readonly contractFrom?: 'catalog' | 'user'
}

/** Stored source bytes, with the format a catalog asset was stored in. */
export interface StoredSourceBytes {
  readonly bytes: Uint8Array
  readonly filename: string
  readonly format?: LookFileFormat
}

/** A look resolved from a source, with what the source itself declares. */
export interface SourceLook {
  readonly kind: 'look'
  readonly look: Look
  readonly record: LookRecord
  /** The contract the look was built under. */
  readonly contract: StoredLUTContractSelection
  /**
   * The source's own contract resolution, whatever contract was supplied:
   * its recommendations stay on offer after a choice.
   */
  readonly declared: LUTContractResolution
  /** The format the source was read in. */
  readonly format: LookFileFormat
}

export type IngestResult =
  | SourceLook
  /**
   * The source reads, but is not a look yet: it needs a contract, or the look
   * rules refuse the complete contract it declares or was given, which the
   * refusal names.
   */
  | {
      readonly kind: 'unconfirmed'
      readonly inspection: LookSourceInspection
      readonly refusal: IngestRefusal
      /** Where an earlier build stored a contract choice for this cube. */
      readonly contractChoiceKey?: string
    }
  | { readonly kind: 'refused'; readonly refusal: IngestRefusal }

export type RebuildResult =
  SourceLook | { readonly kind: 'refused'; readonly refusal: IngestRefusal }

/** What the library needs from the ingest rules, wherever they run. */
export interface LookEngine {
  ingest: (request: IngestRequest) => Promise<IngestResult>
  rebuild: (
    record: LookRecord,
    source: StoredSourceBytes,
  ) => Promise<RebuildResult>
  /** The `lmfg.contract.v1` file that restates a look's contract. */
  contractFile: (contract: LookContract) => Promise<ContractFile>
  /** Release what the engine holds (its worker and its parses). */
  dispose: () => void
}

/** Parses kept for contract trials: a user tries contracts on one source. */
const PARSE_CACHE_SIZE = 4

/** What a parsed source declares about its contract, before any choice. */
function declaredResolution(
  parsed: ParsedLookSource,
  contract: StoredLUTContractSelection,
): LUTContractResolution {
  // A recipe's format fixes its contract.
  return parsed.format === 'recipe'
    ? { kind: 'confirmed', confidence: 'metadata', contract }
    : parsed.table.profileResolution
}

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
    const { sha256 } = await sourceContentIdFromBytes(request.bytes)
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
        // A catalog request names its bytes by the entry's title, which
        // names the look on every surface.
        ...(request.source?.kind === 'catalog' && {
          title: request.filename,
        }),
        contractFrom: request.contractFrom,
      })
      if (resolved.ok)
        return {
          kind: 'look',
          ...resolved.value,
          declared: declaredResolution(parsed.value, resolved.value.contract),
          format: parsed.value.format,
        }
      // A source whose own contract is missing or refused waits for the
      // user's choice, as does one whose supplied contract is complete but
      // refused by the look rules; any other refusal of a supplied contract
      // is the answer.
      const waits = request.contract
        ? resolved.refusal.contract !== undefined
        : resolved.refusal.code !== 'parse-failed'
      if (waits) {
        const inspected = inspectLookSource(parsed.value)
        if (inspected.ok)
          return {
            kind: 'unconfirmed',
            inspection: inspected.value,
            refusal: resolved.refusal,
            ...(!request.contract &&
              parsed.value.format !== 'recipe' &&
              parsed.value.format !== 'adobe-xmp' && {
                contractChoiceKey: contractChoiceKey(
                  parsed.value.table,
                  new TextDecoder().decode(request.bytes),
                ),
              }),
          }
      }
      return { kind: 'refused', refusal: resolved.refusal }
    },
    async rebuild(record, source) {
      const { sha256 } = await sourceContentIdFromBytes(source.bytes)
      const rebuilt = await rebuildLook(
        record,
        { filename: source.filename, sha256, bytes: source.bytes },
        { format: source.format },
      )
      if (!rebuilt.ok) return { kind: 'refused', refusal: rebuilt.refusal }
      const { look, contract, parsed } = rebuilt.value
      return {
        kind: 'look',
        look,
        record,
        contract,
        declared: declaredResolution(parsed, contract),
        format: parsed.format,
      }
    },
    async contractFile(contract) {
      return lookContractFile(contract)
    },
    dispose() {
      parses.clear()
    },
  }
}
