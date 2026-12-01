import type {
  ParsedLUT,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import { buildStoredContractSelection } from '@lumaforge/luma-color-runtime'

// The LUT contract choices earlier builds stored in this browser, keyed by a
// fingerprint of the cube. Nothing writes them any more: a choice the user
// makes now is a look in the library. A stored choice still confirms the
// contract of a cube the library does not hold.

const LUT_PROFILE_SELECTIONS_STORAGE_KEY = 'lumaforge.lutProfileSelections.v1'

/**
 * The key a choice was stored under: an FNV-1a hash of the cube's literal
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
 * A stored record is trusted only in the exact form the writer produced: a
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

/** The contract choice stored for a cube's key, when one is there and trusted. */
export function getStoredLUTContractSelection(
  key: string,
): StoredLUTContractSelection | undefined {
  const storage = getLUTProfileStorage()
  if (!storage) return undefined

  try {
    const raw = storage.getItem(LUT_PROFILE_SELECTIONS_STORAGE_KEY)
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }
    return Object.hasOwn(parsed, key)
      ? readStoredLUTContractSelection((parsed as Record<string, unknown>)[key])
      : undefined
  } catch {
    return undefined
  }
}
