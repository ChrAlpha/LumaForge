import type {
  LookResult,
  LUTColorProfile,
  LUTContractResolution,
  LUTContractSelection,
  ParsedLUT,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildStoredContractSelection,
  createTableLook,
  parseCubeLUT,
} from '@lumaforge/luma-color-runtime'
import type { LookSource } from '@lumaforge/render-engine/manifest'
import { IdentifiedLook } from '@lumaforge/render-engine/manifest'

// Browser storage and application adapters for LUT contracts. Contract
// inference from cube text lives in @lumaforge/luma-color-runtime; this module
// persists user selections by fingerprint and constructs the confirmed look
// once when a loaded LUT or a new contract choice is accepted.

const LUT_PROFILE_SELECTIONS_STORAGE_KEY = 'lumaforge.lutProfileSelections.v1'

export interface BrowserParsedLUT extends ParsedLUT {
  /** The deployed browser key for this source's contract choice. */
  readonly fingerprint: string
  /** Suggestions from the file, retained when a choice replaces its resolution. */
  readonly fileRecommendations?: LUTColorProfile[]
}

/**
 * The key a choice is stored under: an FNV-1a hash of the cube's literal
 * title, grid, domain, comments, sample count and exact decoded text.
 */
export function contractChoiceKey(table: ParsedLUT, content: string): string {
  const key = [
    table.declaredTitle ?? '',
    table.size,
    table.domainMin.join(','),
    table.domainMax.join(','),
    table.comments.join('\n'),
    table.data.length,
    content,
  ].join('\u001F')
  let hash = 0x811C9DC5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x0100_0193)
  }
  return `lut-${(hash >>> 0).toString(36)}`
}

/** The deployed key includes the exact decoded cube text and its literal title. */
export function parseBrowserCube(
  source: string | Uint8Array,
  options: { sourceName?: string } = {},
): BrowserParsedLUT {
  const content =
    typeof source === 'string' ? source : new TextDecoder().decode(source)
  const parsed = parseCubeLUT(content, options)
  return {
    ...parsed,
    fingerprint: contractChoiceKey(parsed, content),
    fileRecommendations:
      'recommendations' in parsed.profileResolution
        ? parsed.profileResolution.recommendations
        : undefined,
  }
}

const STORED_CONTRACT_FIELDS = [
  'inputProfile',
  'role',
  'inputGamut',
  'inputTransfer',
  'inputRange',
  'outputGamut',
  'outputTransfer',
  'outputRange',
] as const satisfies readonly (keyof StoredLUTContractSelection)[]

function getLUTProfileStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/**
 * A stored record is trusted only in the exact form the writer produces: a
 * structured contract whose fields are already canonical. Rebuilding it must
 * return the same fields, so bare strings, aliases, labels, empty, non-string
 * or extra fields, and records the contract rules refuse never confirm a
 * profile.
 */
function readStoredLUTContractSelection(
  value: unknown,
): StoredLUTContractSelection | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  const record = value as Record<string, unknown>
  const knownFields: readonly string[] = STORED_CONTRACT_FIELDS
  if (
    Object.entries(record).some(
      ([field, fieldValue]) =>
        !knownFields.includes(field) ||
        typeof fieldValue !== 'string' ||
        fieldValue === '',
    )
  ) {
    return undefined
  }

  const built = buildStoredContractSelection(record)
  if (!built.ok) return undefined
  const contract = built.value

  return STORED_CONTRACT_FIELDS.every(
    (field) => contract[field] === record[field],
  )
    ? contract
    : undefined
}

function readStoredLUTContractSelections(): Record<
  string,
  StoredLUTContractSelection
> {
  const storage = getLUTProfileStorage()
  if (!storage) return {}

  try {
    const raw = storage.getItem(LUT_PROFILE_SELECTIONS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    return Object.fromEntries(
      Object.entries(parsed)
        .map(([fingerprint, value]) => [
          fingerprint,
          readStoredLUTContractSelection(value),
        ])
        .filter((entry): entry is [string, StoredLUTContractSelection] =>
          Boolean(entry[1]),
        ),
    )
  } catch {
    return {}
  }
}

function writeStoredLUTContractSelections(
  selections: Record<string, StoredLUTContractSelection>,
) {
  const storage = getLUTProfileStorage()
  if (!storage) return

  try {
    storage.setItem(
      LUT_PROFILE_SELECTIONS_STORAGE_KEY,
      JSON.stringify(selections),
    )
  } catch {
    // Storage can be unavailable or quota-limited; profile resolution should still work.
  }
}

export function getStoredLUTContractSelection(
  fingerprint: string,
): StoredLUTContractSelection | undefined {
  return readStoredLUTContractSelections()[fingerprint]
}

export function storeLUTContractSelection(
  fingerprint: string,
  selection: LUTContractSelection,
): StoredLUTContractSelection | undefined {
  const contract = buildStoredContractSelection(selection)
  if (!contract.ok) return undefined

  writeStoredLUTContractSelections({
    ...readStoredLUTContractSelections(),
    [fingerprint]: contract.value,
  })

  return contract.value
}

type ConfirmedLUTContractConfidence = Extract<
  LUTContractResolution,
  { kind: 'confirmed' }
>['confidence']

function withConfirmedContract(
  lut: BrowserParsedLUT,
  contract: StoredLUTContractSelection,
  confidence: ConfirmedLUTContractConfidence,
): BrowserParsedLUT {
  const profileResolution: LUTContractResolution = {
    kind: 'confirmed',
    confidence,
    contract,
  }

  return { ...lut, profileResolution }
}

/** Pure contract application: never reads or writes user storage. */
function withLUTContract(
  lut: BrowserParsedLUT,
  selection: LUTContractSelection,
  confidence: ConfirmedLUTContractConfidence,
): BrowserParsedLUT | undefined {
  const contract = buildStoredContractSelection(selection)
  return contract.ok
    ? withConfirmedContract(lut, contract.value, confidence)
    : undefined
}

/**
 * Applies an explicit user selection and persists it by fingerprint so the
 * same LUT content resolves to it on a later load.
 */
export function applyLUTContractSelection(
  lut: BrowserParsedLUT,
  selection: LUTContractSelection,
): BrowserParsedLUT | undefined {
  const selected = withLUTContract(lut, selection, 'user')
  if (selected) storeLUTContractSelection(lut.fingerprint, selection)
  return selected
}

function hasMalformedDeclaration(lut: BrowserParsedLUT): boolean {
  const resolution = lut.profileResolution
  return resolution.kind === 'unknown' && Boolean(resolution.issues?.length)
}

/**
 * Applies a contract that ships with the LUT source (a trusted catalog entry)
 * as metadata. An invalid field in the file needs an explicit user choice.
 */
export function applyTrustedLUTContract(
  lut: BrowserParsedLUT,
  selection: LUTContractSelection,
): BrowserParsedLUT | undefined {
  if (hasMalformedDeclaration(lut)) return lut
  return withLUTContract(lut, selection, 'metadata')
}

/**
 * Re-applies a persisted user contract to a LUT parsed without storage access
 * (the parse worker has none), keyed by fingerprint so the cube text is not
 * scanned again. Confirmed contracts and malformed explicit declarations
 * take precedence over storage.
 */
export function restorePersistedLUTContract(
  lut: BrowserParsedLUT,
): BrowserParsedLUT {
  if (
    lut.profileResolution.kind === 'confirmed' ||
    hasMalformedDeclaration(lut)
  )
    return lut

  const storedProfile = getStoredLUTContractSelection(lut.fingerprint)
  return storedProfile
    ? withConfirmedContract(lut, storedProfile, 'persisted-user')
    : lut
}

type IdentifiedLookResult =
  | Exclude<LookResult, { ok: true }>
  | (Extract<LookResult, { ok: true }> & { readonly look: IdentifiedLook })

/** A loaded table and the result of applying its confirmed declaration, when present. */
export interface LoadedLUT extends BrowserParsedLUT {
  readonly lookResult: IdentifiedLookResult | null
  readonly lookSource?: LookSource
}

export function prepareLoadedLUT(
  parsed: BrowserParsedLUT,
  lookSource?: LookSource,
): LoadedLUT {
  const resolution = parsed.profileResolution
  const result =
    resolution.kind === 'confirmed'
      ? createTableLook(parsed, resolution.contract)
      : null
  return {
    ...parsed,
    lookSource:
      parsed.lumixPhotoStyle && lookSource?.kind === 'file'
        ? { ...lookSource, format: 'lumix-cube' }
        : lookSource,
    lookResult: result?.ok
      ? { ...result, look: new IdentifiedLook(result.look) }
      : result,
  }
}
