import type {
  CubeFormat,
  Look,
  LookIssue,
  LUTContractResolution,
  LUTContractSelection,
  ParsedLUT,
  RecipeDocument,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildCubeContractSelection,
  createRecipeLook,
  createTableLook,
  DISPLAY_BASE_RENDERING,
  getLUTColorProfile,
  isSupportedLUT,
  LumixPhotoStyleError,
  parseCubeLUT,
  parseRecipeDocument,
  validateLUT,
} from '@lumaforge/luma-color-runtime'
import type { LookRecord, LookSource } from '@lumaforge/render-engine/manifest'
import {
  fileLookSource,
  fingerprintLook,
  lookIdentity,
} from '@lumaforge/render-engine/manifest'

import { AdobeRgbTableError } from './targets/adobe-rgbtable'
import { readAdobeXmpLut } from './targets/adobe-xmp-ingest'
import {
  adobeXmpPrefixBytes,
  hasAdobeXmpPrefix,
  maxAdobeXmpBytes,
} from './targets/adobe-xmp-packet'

/** A look file's format, as its source records it. */
export type LookFileFormat = Extract<LookSource, { kind: 'file' }>['format']

/** Why a source could not become a look, in terms every surface maps to its own. */
export type IngestRefusalCode =
  | 'format-unsupported'
  | 'look-record'
  | 'parse-failed'
  | 'contract-invalid'
  | 'contract-conflict'
  | 'contract-incomplete'
  | 'unsupported-output'

/** A contract a user or agent supplies: unchecked fields the contract rules validate. */
export type SuppliedContract = Readonly<
  Partial<Record<keyof LUTContractSelection, unknown>>
>

/** A contract a surface may offer: the selection, and the registry profile it names. */
export interface ContractCandidate {
  readonly contract: StoredLUTContractSelection
  readonly profileId?: string
}

export interface IngestRefusal {
  readonly code: IngestRefusalCode
  readonly message: string
  /** The reader's own issue code (a LUMIX Photo Style or Adobe RGBTable issue). */
  readonly issue?: string
  readonly issues?: readonly (string | LookIssue)[]
  readonly resolution?: LUTContractResolution
  readonly candidates?: readonly ContractCandidate[]
  readonly cause?: unknown
}

export type IngestOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: IngestRefusal }

const accepted = <T>(value: T): IngestOutcome<T> => ({ ok: true, value })
const refused = (
  refusal: IngestRefusal,
): { ok: false; refusal: IngestRefusal } => ({
  ok: false,
  refusal,
})

/** The bytes a source format needs to be recognized before it is read. */
export const LOOK_SOURCE_PREFIX_BYTES = adobeXmpPrefixBytes

/** The largest source a format admits, where the format bounds it. */
export function maxLookSourceBytes(format: LookFileFormat): number | null {
  return format === 'adobe-xmp' ? maxAdobeXmpBytes : null
}

/**
 * The format of a look source: a declared format first, then a Camera Raw
 * packet in its first bytes, then `.json` (the only JSON look source is a
 * recipe), then a cube extension.
 */
export function lookFileFormat(
  filename: string,
  options: { readonly declared?: string; readonly prefix?: Uint8Array } = {},
): IngestOutcome<LookFileFormat> {
  const { declared, prefix } = options
  const xmp =
    prefix === undefined
      ? filename.toLowerCase().endsWith('.xmp')
      : hasAdobeXmpPrefix(prefix.subarray(0, LOOK_SOURCE_PREFIX_BYTES))
  if (declared === 'adobe-xmp' || (declared === undefined && xmp))
    return accepted('adobe-xmp')
  if (declared === 'cube' || declared === 'lumix-cube')
    return accepted(declared)
  if (
    declared === 'recipe' ||
    (declared === undefined && /\.json$/i.test(filename))
  )
    return accepted('recipe')
  if (declared === undefined && isSupportedLUT(filename))
    return accepted('cube')
  return refused({
    code: 'format-unsupported',
    message: `Unsupported look format for ${filename}. The supported formats are cube, lumix-cube, adobe-xmp and recipe.`,
  })
}

/** Whether text is a JSON look record, which only lmfg writes and no reader ingests. */
export function isLookRecordText(text: string): boolean {
  if (!text.trimStart().startsWith('{')) return false
  try {
    const value = JSON.parse(text) as { schema?: unknown } | null
    return (
      value?.schema === ('lumaforge.look.v1' satisfies LookRecord['schema'])
    )
  } catch {
    return false
  }
}

/** The bytes of one source, as a surface read and hashed them. */
export interface LookSourceBytes {
  readonly filename: string
  readonly sha256: string
  readonly bytes: Uint8Array
}

/** A parsed look source: a table, or a recipe document. */
export type ParsedLookSource = LookSourceBytes &
  (
    | {
        readonly format: Exclude<LookFileFormat, 'recipe'>
        readonly table: ParsedLUT
      }
    | { readonly format: 'recipe'; readonly recipe: RecipeDocument }
  )

type ParsedRecipe = Extract<ParsedLookSource, { format: 'recipe' }>
type ParsedTable = Exclude<ParsedLookSource, ParsedRecipe>

/**
 * Parse a source in its format. `recordedFormat` reopens a stored source in
 * the format its record names, so a cube never changes reading rules.
 */
export async function parseLookSource(
  source: LookSourceBytes,
  format: LookFileFormat,
  recordedFormat?: LookFileFormat,
): Promise<IngestOutcome<ParsedLookSource>> {
  const { filename, bytes } = source
  if (format === 'recipe') {
    const text = new TextDecoder().decode(bytes)
    const read = parseRecipeDocument(text, { sourceName: filename })
    if (!read.ok && isLookRecordText(text))
      return refused({
        code: 'look-record',
        message: `${filename} is a look record, not a look source.`,
      })
    if (!read.ok)
      return refused({
        code: 'parse-failed',
        message: `Failed to parse ${filename}: ${read.issues.join(' ')}`,
        issues: read.issues,
      })
    return accepted({ ...source, format, recipe: read.recipe })
  }
  let table: ParsedLUT
  try {
    table =
      format === 'adobe-xmp'
        ? await readAdobeXmpLut(bytes, filename)
        : parseCubeLUT(new TextDecoder().decode(bytes), {
            sourceName: filename,
            format: format as CubeFormat,
            recordedFormat:
              recordedFormat === undefined ? undefined : (format as CubeFormat),
          })
    const checked = validateLUT(table)
    if (!checked.valid) throw new Error(checked.errors.join(' '))
  } catch (error) {
    return refused({
      code: 'parse-failed',
      message: `Failed to parse ${filename}: ${error instanceof Error ? error.message : String(error)}`,
      ...((error instanceof LumixPhotoStyleError ||
        error instanceof AdobeRgbTableError) && { issue: error.code }),
      cause: error,
    })
  }
  return accepted({
    ...source,
    format: table.lumixPhotoStyle ? 'lumix-cube' : format,
    table,
  })
}

/** The selection a stored contract restates, naming its input profile only when the registry knows it. */
function selectionOf(
  contract: StoredLUTContractSelection,
): LUTContractSelection {
  return {
    role: contract.role,
    ...(contract.inputProfile !== undefined &&
      getLUTColorProfile(contract.inputProfile) && {
        inputProfile: contract.inputProfile,
      }),
    inputGamut: contract.inputGamut,
    inputTransfer: contract.inputTransfer,
    inputRange: contract.inputRange,
    ...(contract.outputGamut && { outputGamut: contract.outputGamut }),
    ...(contract.outputTransfer && { outputTransfer: contract.outputTransfer }),
    ...(contract.outputRange && { outputRange: contract.outputRange }),
  }
}

function candidatesOf(
  resolution: LUTContractResolution,
): readonly ContractCandidate[] {
  if (resolution.kind === 'confirmed')
    return [
      {
        contract: resolution.contract,
        profileId: resolution.contract.inputProfile,
      },
    ]
  if (resolution.kind === 'unknown') return []
  return resolution.recommendations.map((profile) => ({
    contract: profile,
    profileId: profile.id,
  }))
}

/**
 * Apply a supplied contract. Where the format fixes the contract, the
 * supplied one may restate it but not change it.
 */
function supplyContract(
  supplied: SuppliedContract,
  candidates: readonly ContractCandidate[],
  fixed?: { contract: StoredLUTContractSelection; conflict: string },
  photoStyle?: string,
): IngestOutcome<StoredLUTContractSelection> {
  const applied = buildCubeContractSelection(
    fixed ? { ...selectionOf(fixed.contract), ...supplied } : supplied,
    photoStyle,
  )
  if (!applied.ok) {
    const issues = applied.issues.map((issue) => issue.message)
    return refused({
      code: 'contract-invalid',
      message: issues.join(' '),
      issues,
      candidates,
    })
  }
  if (
    fixed &&
    (Object.keys(fixed.contract) as (keyof StoredLUTContractSelection)[]).some(
      (key) => applied.value[key] !== fixed.contract[key],
    )
  )
    return refused({
      code: 'contract-conflict',
      message: fixed.conflict,
      candidates,
    })
  return accepted(applied.value)
}

export interface ResolvedLook {
  readonly look: Look
  readonly record: LookRecord
}

/** A recipe's look, its record, and the one contract its format fixes. */
function buildRecipe(
  parsed: ParsedRecipe,
): IngestOutcome<ResolvedLook & { contract: StoredLUTContractSelection }> {
  const { recipe } = parsed
  const built = createRecipeLook(recipe.params, recipe.size)
  if (!built.ok)
    return refused({
      code: 'parse-failed',
      message: built.issues.map((issue) => issue.message).join(' '),
      issues: built.issues,
    })
  const { contract } = built.look
  const fixed = buildCubeContractSelection({
    role: contract.role,
    inputGamut: contract.input.gamut,
    inputTransfer: contract.input.transfer,
    inputRange: contract.input.range,
    outputGamut: contract.output.gamut,
    outputTransfer: contract.output.transfer,
    outputRange: contract.output.range,
  })
  if (!fixed.ok) throw new Error(fixed.issues.map((i) => i.message).join(' '))
  const identity = lookIdentity(built.look)
  return accepted({
    look: built.look,
    contract: fixed.value,
    record: {
      schema: 'lumaforge.look.v1',
      look_sha256: fingerprintLook(identity),
      identity,
      title: recipe.title,
      provenance: {
        source: fileLookSource(parsed.filename, parsed.sha256, parsed.format),
        contract_source: 'format-rule',
        assumptions: built.assumptions,
      },
    },
  })
}

function resolveRecipe(
  parsed: ParsedRecipe,
  contract?: SuppliedContract,
): IngestOutcome<ResolvedLook> {
  const built = buildRecipe(parsed)
  if (!built.ok) return built
  const { look, record } = built.value
  if (contract) {
    const supplied = supplyContract(
      contract,
      [
        {
          contract: built.value.contract,
          profileId: built.value.contract.inputProfile,
        },
      ],
      {
        contract: built.value.contract,
        conflict:
          'A recipe maps display sRGB to display sRGB; the supplied contract differs.',
      },
    )
    if (!supplied.ok) return supplied
  }
  return accepted({ look, record })
}

function resolveTable(
  parsed: ParsedTable,
  contract?: SuppliedContract,
): IngestOutcome<ResolvedLook> {
  const { table } = parsed
  const resolution = table.profileResolution
  const adobeContract =
    parsed.format === 'adobe-xmp' && resolution.kind === 'confirmed'
      ? resolution.contract
      : undefined
  let profile: StoredLUTContractSelection
  if (contract) {
    const supplied = supplyContract(
      contract,
      candidatesOf(resolution),
      adobeContract && {
        contract: adobeContract,
        conflict:
          'The supplied contract conflicts with the Adobe RGBTable color space.',
      },
      table.lumixPhotoStyle,
    )
    if (!supplied.ok) return supplied
    profile = supplied.value
  } else if (resolution.kind === 'confirmed') {
    profile = resolution.contract
  } else {
    return refused({
      code:
        resolution.kind === 'unsupported-output'
          ? 'unsupported-output'
          : 'contract-incomplete',
      message:
        (resolution.kind === 'unknown' && resolution.issues?.join(' ')) ||
        `${parsed.filename} requires a confirmed color contract.`,
      resolution,
      candidates: candidatesOf(resolution),
    })
  }
  const result = createTableLook(table, profile)
  if (!result.ok) {
    const issue = result.issues[0]
    if (issue.code === 'invalid-table')
      return refused({
        code: 'parse-failed',
        message: issue.message,
        issues: result.issues,
      })
    return refused({
      code:
        issue.code === 'output-transfer-linear'
          ? 'unsupported-output'
          : 'contract-incomplete',
      message: issue.message,
      issues: result.issues,
      candidates: candidatesOf(resolution),
    })
  }
  const identity = lookIdentity(result.look)
  return accepted({
    look: result.look,
    record: {
      schema: 'lumaforge.look.v1',
      look_sha256: fingerprintLook(identity),
      identity,
      title: table.title,
      provenance: {
        source: fileLookSource(parsed.filename, parsed.sha256, parsed.format),
        ...(adobeContract && {
          authored_for: 'adobe-camera-raw' as const,
          base_rendering: DISPLAY_BASE_RENDERING,
        }),
        ...(table.lumixPhotoStyle &&
          table.lumixPhotoStyle !== 'VLOG' && {
            authored_for: 'panasonic-photo-style' as const,
          }),
        contract_source:
          adobeContract || table.lumixPhotoStyle === 'VLOG'
            ? 'format-rule'
            : contract
              ? 'user'
              : 'file-metadata',
        assumptions: result.assumptions,
      },
    },
  })
}

/**
 * The look a parsed source declares, under its own contract or a supplied
 * one. A parse may be resolved any number of times.
 */
export function resolveLookSource(
  parsed: ParsedLookSource,
  options: { readonly contract?: SuppliedContract } = {},
): IngestOutcome<ResolvedLook> {
  return parsed.format === 'recipe'
    ? resolveRecipe(parsed, options.contract)
    : resolveTable(parsed, options.contract)
}

/** What a surface reports about a source before anything is stored. */
export interface LookSourceInspection {
  readonly format: LookFileFormat
  readonly contractSource?: 'format-rule'
  readonly authoredFor?: 'adobe-camera-raw'
  readonly baseRendering?: typeof DISPLAY_BASE_RENDERING
  readonly filename: string
  readonly sha256: string
  readonly byteSize: number
  readonly title: string
  readonly size: number
  readonly domainMin: readonly [number, number, number]
  readonly domainMax: readonly [number, number, number]
  readonly comments: readonly string[]
  readonly validationErrors: readonly string[]
  readonly resolution: LUTContractResolution
  readonly candidates: readonly ContractCandidate[]
  /** The look's record when its contract is confirmed and it resolves. */
  readonly record: LookRecord | null
}

function inspectRecipe(
  parsed: ParsedRecipe,
): IngestOutcome<LookSourceInspection> {
  const built = buildRecipe(parsed)
  if (!built.ok) return built
  const { look, record, contract } = built.value
  return accepted({
    format: parsed.format,
    contractSource: 'format-rule',
    filename: parsed.filename,
    sha256: parsed.sha256,
    byteSize: parsed.bytes.byteLength,
    title: record.title,
    size: look.operator.size,
    domainMin: [...look.operator.domainMin],
    domainMax: [...look.operator.domainMax],
    comments: [],
    validationErrors: [],
    resolution: { kind: 'confirmed', confidence: 'metadata', contract },
    candidates: [{ contract, profileId: contract.inputProfile }],
    record,
  })
}

function inspectTable(
  parsed: ParsedTable,
): IngestOutcome<LookSourceInspection> {
  const { table } = parsed
  const resolution = table.profileResolution
  const errors =
    resolution.kind === 'unknown' ? [...(resolution.issues ?? [])] : []
  let record: LookRecord | null = null
  if (!errors.length && resolution.kind === 'confirmed') {
    const resolved = resolveTable(parsed)
    if (resolved.ok) record = resolved.value.record
    else if (resolved.refusal.code === 'parse-failed') return resolved
    else errors.push(resolved.refusal.message)
  }
  return accepted({
    format: parsed.format,
    ...(record?.provenance.authored_for === 'adobe-camera-raw' && {
      authoredFor: record.provenance.authored_for,
      baseRendering: record.provenance.base_rendering,
    }),
    ...((parsed.format === 'adobe-xmp' || table.lumixPhotoStyle === 'VLOG') && {
      contractSource: 'format-rule' as const,
    }),
    filename: parsed.filename,
    sha256: parsed.sha256,
    byteSize: parsed.bytes.byteLength,
    title: table.title,
    size: table.size,
    domainMin: table.domainMin,
    domainMax: table.domainMax,
    comments: table.comments,
    validationErrors: errors,
    resolution,
    candidates: candidatesOf(resolution),
    record,
  })
}

/** Report a parsed source: its facts, its contract resolution, and its record when confirmed. */
export function inspectLookSource(
  parsed: ParsedLookSource,
): IngestOutcome<LookSourceInspection> {
  return parsed.format === 'recipe'
    ? inspectRecipe(parsed)
    : inspectTable(parsed)
}
