import { Buffer } from 'node:buffer'
import type { FileHandle } from 'node:fs/promises'
import { open, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'

import {
  AdobeRgbTableError,
  adobeXmpPrefixBytes,
  hasAdobeXmpPrefix,
  maxAdobeXmpBytes,
  readAdobeXmpLut,
} from '@lumaforge/look-compiler'
import type {
  CubeFormat,
  Look,
  LookContract,
  LUTContractResolution,
  ParsedLUT,
  RecipeDocument,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildCubeContractSelection,
  createRecipeLook,
  createTableLook,
  describeContractInput,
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
  sha256Hex,
} from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput } from '../schemas/params'
import { LutContractInputSchema } from '../schemas/params'
import type {
  LookInspectResult,
  LutProfileOutput,
  LutResolutionOutput,
} from '../schemas/results'

type FileFormat = Extract<LookSource, { kind: 'file' }>['format']

/** A read look source: a parsed table, or a recipe document. */
export type LoadedLookFile = {
  absolutePath: string
  filename: string
  sha256: string
  bytes: Uint8Array
} & (
  | { format: Exclude<FileFormat, 'recipe'>; parsed: ParsedLUT }
  | { format: 'recipe'; recipe: RecipeDocument }
)

export type ResolvedLook = {
  look: Look
  record: LookRecord
}

const inspectAction = (path: string) => `lmfg look inspect "${path}"`
export const repairAction = 'Repair or replace the .cube file.'
const repairRecipeAction = 'Repair the lumaforge.recipe.v1 document.'

export function requireCubeFormat(
  filename: string,
  format?: string,
): CubeFormat {
  if (
    format === undefined
      ? !isSupportedLUT(filename)
      : format !== 'cube' && format !== 'lumix-cube'
  ) {
    throw new LmfgError('look.format_unsupported', {
      message: `Unsupported look format for ${filename}. The supported formats are cube and lumix-cube.`,
    })
  }
  return format === 'lumix-cube' ? format : 'cube'
}

async function hasXmpPrefix(file: FileHandle): Promise<boolean> {
  const prefix = Buffer.alloc(adobeXmpPrefixBytes)
  const { bytesRead } = await file.read(prefix, 0, prefix.length, 0)
  return hasAdobeXmpPrefix(prefix.subarray(0, bytesRead))
}

function lookFormat(
  filename: string,
  declared?: string,
  xmp = false,
): FileFormat {
  if (declared === 'adobe-xmp' || (declared === undefined && xmp))
    return 'adobe-xmp'
  if (declared === 'cube' || declared === 'lumix-cube') return declared
  // A recipe document is the only JSON look source.
  if (
    declared === 'recipe' ||
    (declared === undefined && /\.json$/i.test(filename))
  )
    return 'recipe'
  if (declared === undefined && isSupportedLUT(filename)) return 'cube'
  throw new LmfgError('look.format_unsupported', {
    message: `Unsupported look format for ${filename}. The supported formats are cube, lumix-cube, adobe-xmp and recipe.`,
  })
}

async function openLookSource(path: string) {
  try {
    if (!(await stat(path)).isFile()) {
      throw new LmfgError('args.invalid', {
        message: `Look source is not a file: ${path}`,
      })
    }
    return await open(path, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function checkXmpSize(size: number) {
  if (size > maxAdobeXmpBytes)
    throw new LmfgError('look.format_unsupported', {
      message: `Adobe XMP packet exceeds the ${maxAdobeXmpBytes} byte size limit.`,
      details: { max_bytes: maxAdobeXmpBytes },
    })
}

async function readXmpBytes(file: FileHandle) {
  checkXmpSize((await file.stat()).size)
  // The end offset is inclusive. Reading one extra byte detects a file
  // that grows past the limit after stat without admitting a truncated packet.
  const bytes = await buffer(
    file.createReadStream({
      autoClose: false,
      start: 0,
      end: maxAdobeXmpBytes,
    }),
  )
  checkXmpSize(bytes.length)
  return bytes
}

async function readAndHash(file: FileHandle, format?: FileFormat) {
  const bytes =
    format === 'adobe-xmp' ? await readXmpBytes(file) : await file.readFile()
  return { bytes, sha256: sha256Hex(bytes) }
}

/** Read and hash one snapshot. An absent source has no bytes to verify. */
export async function readLookSourceBytes(path: string) {
  const file = await openLookSource(path)
  if (!file) return null
  try {
    return await readAndHash(file)
  } finally {
    await file.close()
  }
}

export async function loadLookFile(
  path: string,
  cwd: string,
  options: {
    format?: string
    recordedFormat?: FileFormat
    expectedSha256?: string
  } = {},
): Promise<LoadedLookFile> {
  const absolutePath = resolve(cwd, path)
  const filename = basename(absolutePath)
  const declared = options.recordedFormat ?? options.format
  const explicit =
    declared === undefined ? undefined : lookFormat(filename, declared)
  const file = await openLookSource(absolutePath)
  let format: FileFormat
  let source: Awaited<ReturnType<typeof readAndHash>>
  try {
    format =
      explicit ??
      lookFormat(
        filename,
        undefined,
        file
          ? await hasXmpPrefix(file)
          : filename.toLowerCase().endsWith('.xmp'),
      )
    if (!file)
      throw new LmfgError('file.not_found', {
        message: `Look source not found: ${absolutePath}`,
      })
    source = await readAndHash(file, format)
  } finally {
    await file?.close()
  }
  if (options.expectedSha256 && options.expectedSha256 !== source.sha256)
    throw new LmfgError('look.identity_mismatch', {
      message: 'The stored source bytes do not match the look record.',
      details: {
        expected_sha256: options.expectedSha256,
        actual_sha256: source.sha256,
      },
    })
  return parseLookBytes(
    absolutePath,
    filename,
    source.bytes,
    source.sha256,
    format,
    options.recordedFormat,
  )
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

/** Parse the same bytes the local reader or fetch verifier hashed. */
export async function parseLookBytes(
  absolutePath: string,
  filename: string,
  bytes: Uint8Array,
  sha256: string,
  format: FileFormat,
  recordedFormat?: FileFormat,
): Promise<LoadedLookFile> {
  const source = { absolutePath, filename, sha256, bytes }
  if (format === 'recipe') {
    const text = new TextDecoder().decode(bytes)
    const read = parseRecipeDocument(text, { sourceName: filename })
    if (!read.ok && isLookRecordText(text))
      throw new LmfgError('look.format_unsupported', {
        message: `${filename} is a look record, not a look source.`,
        suggestedNextActions: [
          `lmfg look show "${absolutePath}"`,
          `lmfg look compile "${absolutePath}" --target <target>`,
        ],
      })
    if (!read.ok)
      throw new LmfgError('look.parse_failed', {
        message: `Failed to parse ${filename}: ${read.issues.join(' ')}`,
        suggestedNextActions: [repairRecipeAction],
        details: { issues: read.issues },
      })
    return { ...source, format, recipe: read.recipe }
  }
  let parsed: ParsedLUT
  try {
    parsed =
      format === 'adobe-xmp'
        ? await readAdobeXmpLut(bytes, filename)
        : parseCubeLUT(new TextDecoder().decode(bytes), {
            sourceName: filename,
            format,
            recordedFormat: recordedFormat === undefined ? undefined : format,
          })
    const table = validateLUT(parsed)
    if (!table.valid) throw new Error(table.errors.join(' '))
  } catch (error) {
    throw new LmfgError('look.parse_failed', {
      suggestedNextActions: [
        format === 'adobe-xmp'
          ? 'Supply a Camera Raw Look profile containing only a supported RGB table.'
          : repairAction,
      ],
      ...((error instanceof LumixPhotoStyleError ||
        error instanceof AdobeRgbTableError) && {
        details: { issue: error.code },
      }),
      message: `Failed to parse ${filename}: ${error instanceof Error ? error.message : String(error)}`,
      cause: error,
    })
  }
  return {
    ...source,
    format: parsed.lumixPhotoStyle ? 'lumix-cube' : format,
    parsed,
  }
}

function profileToOutput(
  profile: StoredLUTContractSelection,
  names = describeContractInput(profile),
): LutProfileOutput {
  return {
    profile_id: names.id,
    label: names.label,
    role: profile.role,
    input_gamut: profile.inputGamut,
    input_transfer: profile.inputTransfer,
    input_range: profile.inputRange,
    output_gamut: profile.outputGamut ?? null,
    output_transfer: profile.outputTransfer ?? null,
    output_range: profile.outputRange ?? null,
  }
}

function profileToContractInput(
  profile: StoredLUTContractSelection,
  id = profile.inputProfile,
): LutContractInput {
  const registered = id ? getLUTColorProfile(id) : undefined
  return LutContractInputSchema.parse({
    role: profile.role,
    ...(registered ? { input_profile: registered.id } : {}),
    input_gamut: profile.inputGamut,
    input_transfer: profile.inputTransfer,
    input_range: profile.inputRange,
    ...(profile.outputGamut ? { output_gamut: profile.outputGamut } : {}),
    ...(profile.outputTransfer
      ? { output_transfer: profile.outputTransfer }
      : {}),
    ...(profile.outputRange ? { output_range: profile.outputRange } : {}),
  })
}

function resolutionToOutput(
  resolution: LUTContractResolution,
): LutResolutionOutput {
  switch (resolution.kind) {
    case 'confirmed': {
      return {
        kind: 'confirmed',
        confidence: resolution.confidence,
        profile: profileToOutput(resolution.contract),
      }
    }
    case 'recommended':
    case 'unsupported-output': {
      return {
        kind: resolution.kind,
        recommendations: resolution.recommendations.map((p) =>
          profileToOutput(p, p),
        ),
      }
    }
    default: {
      return { kind: 'unknown' }
    }
  }
}

type AppliedContract =
  | { ok: true; contract: StoredLUTContractSelection }
  | { ok: false; issues: string[] }

function applyContractSelection(
  input: LutContractInput,
  photoStyle?: string,
): AppliedContract {
  const contract = buildCubeContractSelection(
    {
      role: input.role,
      ...(Object.hasOwn(input, 'input_profile') && {
        inputProfile: input.input_profile,
      }),
      ...(Object.hasOwn(input, 'input_gamut') && {
        inputGamut: input.input_gamut,
      }),
      ...(Object.hasOwn(input, 'input_transfer') && {
        inputTransfer: input.input_transfer,
      }),
      ...(Object.hasOwn(input, 'input_range') && {
        inputRange: input.input_range,
      }),
      ...(Object.hasOwn(input, 'output_gamut') && {
        outputGamut: input.output_gamut,
      }),
      ...(Object.hasOwn(input, 'output_transfer') && {
        outputTransfer: input.output_transfer,
      }),
      ...(Object.hasOwn(input, 'output_range') && {
        outputRange: input.output_range,
      }),
    },
    photoStyle,
  )
  if (!contract.ok)
    return {
      ok: false,
      issues: contract.issues.map((issue) => issue.message),
    }
  return { ok: true, contract: contract.value }
}

function candidates(resolution: LUTContractResolution): LutContractInput[] {
  if (resolution.kind === 'confirmed')
    return [profileToContractInput(resolution.contract)]
  if (resolution.kind === 'unknown') return []
  return resolution.recommendations.map((p) => profileToContractInput(p, p.id))
}

/**
 * Apply a supplied contract. Where the format fixes the contract, the
 * supplied one may restate it but not change it.
 */
function supplyContract(
  input: LutContractInput,
  path: string,
  candidateInputs: LutContractInput[],
  fixed?: { contract: StoredLUTContractSelection; conflict: string },
  photoStyle?: string,
): StoredLUTContractSelection {
  const applied = applyContractSelection(
    fixed ? { ...profileToContractInput(fixed.contract), ...input } : input,
    photoStyle,
  )
  if (!applied.ok)
    throw new LmfgError('look.contract.invalid', {
      message: applied.issues.join(' '),
      retryable: true,
      suggestedNextActions: [inspectAction(path)],
      details: { issues: applied.issues, candidates: candidateInputs },
    })
  if (
    fixed &&
    (Object.keys(fixed.contract) as (keyof StoredLUTContractSelection)[]).some(
      (key) => applied.contract[key] !== fixed.contract[key],
    )
  )
    throw new LmfgError('look.contract.invalid', {
      message: fixed.conflict,
      details: { candidates: candidateInputs },
    })
  return applied.contract
}

type RecipeLookFile = Extract<LoadedLookFile, { format: 'recipe' }>

/** A recipe's look and the one contract its format fixes. */
function buildRecipeLook({ recipe }: RecipeLookFile) {
  const built = createRecipeLook(recipe.params, recipe.size)
  if (!built.ok)
    throw new LmfgError('look.parse_failed', {
      message: built.issues.map((issue) => issue.message).join(' '),
      suggestedNextActions: [repairRecipeAction],
      details: { issues: built.issues },
    })
  const fixed = applyContractSelection(
    contractInputFromLook(built.look.contract),
  )
  if (!fixed.ok) throw new Error(fixed.issues.join(' '))
  return { ...built, contract: fixed.contract }
}

function recipeRecord(
  loaded: RecipeLookFile,
  look: Look,
  assumptions: LookRecord['provenance']['assumptions'],
): LookRecord {
  const identity = lookIdentity(look)
  return {
    schema: 'lumaforge.look.v1',
    look_sha256: fingerprintLook(identity),
    identity,
    title: loaded.recipe.title,
    provenance: {
      source: fileLookSource(loaded.filename, loaded.sha256, loaded.format),
      contract_source: 'format-rule',
      assumptions,
    },
  }
}

function resolveRecipeLook(
  loaded: RecipeLookFile,
  contractInput?: LutContractInput,
): ResolvedLook {
  const { look, assumptions, contract } = buildRecipeLook(loaded)
  if (contractInput)
    supplyContract(
      contractInput,
      loaded.absolutePath,
      [profileToContractInput(contract)],
      {
        contract,
        conflict:
          'A recipe maps display sRGB to display sRGB; the supplied contract differs.',
      },
    )
  return { look, record: recipeRecord(loaded, look, assumptions) }
}

function inspectRecipe(loaded: RecipeLookFile): LookInspectResult {
  const { look, assumptions, contract } = buildRecipeLook(loaded)
  const record = recipeRecord(loaded, look, assumptions)
  return {
    path: loaded.absolutePath,
    format: loaded.format,
    contract_source: 'format-rule',
    filename: loaded.filename,
    sha256: loaded.sha256,
    byte_size: loaded.bytes.byteLength,
    title: record.title,
    size: look.operator.size,
    domain_min: [...look.operator.domainMin],
    domain_max: [...look.operator.domainMax],
    comments: [],
    valid: true,
    validation_errors: [],
    resolution: resolutionToOutput({
      kind: 'confirmed',
      confidence: 'metadata',
      contract,
    }),
    candidates: [profileToContractInput(contract)],
    look_sha256: record.look_sha256,
    contract: record.identity.contract,
    assumptions,
  }
}

export function resolveFileLook(
  loaded: LoadedLookFile,
  contractInput?: LutContractInput,
): ResolvedLook {
  if (loaded.format === 'recipe')
    return resolveRecipeLook(loaded, contractInput)
  const { parsed } = loaded
  const resolution = parsed.profileResolution
  const adobeContract =
    loaded.format === 'adobe-xmp' && resolution.kind === 'confirmed'
      ? resolution.contract
      : undefined
  let profile: StoredLUTContractSelection
  if (contractInput) {
    profile = supplyContract(
      contractInput,
      loaded.absolutePath,
      candidates(resolution),
      adobeContract && {
        contract: adobeContract,
        conflict:
          'The supplied contract conflicts with the Adobe RGBTable color space.',
      },
      parsed.lumixPhotoStyle,
    )
  } else if (resolution.kind === 'confirmed') {
    profile = resolution.contract
  } else {
    throw new LmfgError(
      resolution.kind === 'unsupported-output'
        ? 'look.contract.unsupported_output'
        : 'look.contract.incomplete',
      {
        message:
          (resolution.kind === 'unknown' && resolution.issues?.join(' ')) ||
          `${loaded.filename} requires a confirmed color contract.`,
        retryable: true,
        suggestedNextActions: [inspectAction(loaded.absolutePath)],
        details: {
          resolution: resolutionToOutput(resolution),
          candidates: candidates(resolution),
        },
      },
    )
  }
  const result = createTableLook(parsed, profile)
  if (!result.ok) {
    const issue = result.issues[0]
    if (issue.code === 'invalid-table')
      throw new LmfgError('look.parse_failed', {
        message: issue.message,
        suggestedNextActions: [repairAction],
        details: { issues: result.issues },
      })
    throw new LmfgError(
      issue.code === 'output-transfer-linear'
        ? 'look.contract.unsupported_output'
        : 'look.contract.incomplete',
      {
        message: issue.message,
        retryable: true,
        suggestedNextActions: [inspectAction(loaded.absolutePath)],
        details: { issues: result.issues, candidates: candidates(resolution) },
      },
    )
  }

  const identity = lookIdentity(result.look)
  return {
    look: result.look,
    record: {
      schema: 'lumaforge.look.v1',
      look_sha256: fingerprintLook(identity),
      identity,
      title: parsed.title,
      provenance: {
        source: fileLookSource(loaded.filename, loaded.sha256, loaded.format),
        ...(adobeContract && {
          authored_for: 'adobe-camera-raw' as const,
          base_rendering: DISPLAY_BASE_RENDERING,
        }),
        ...(parsed.lumixPhotoStyle &&
          parsed.lumixPhotoStyle !== 'VLOG' && {
            authored_for: 'panasonic-photo-style',
          }),
        contract_source:
          adobeContract || parsed.lumixPhotoStyle === 'VLOG'
            ? 'format-rule'
            : contractInput
              ? 'user'
              : 'file-metadata',
        assumptions: result.assumptions,
      },
    },
  }
}

export function inspectLook(loaded: LoadedLookFile): LookInspectResult {
  if (loaded.format === 'recipe') return inspectRecipe(loaded)
  const { parsed } = loaded
  const resolution = parsed.profileResolution
  const errors =
    resolution.kind === 'unknown' ? [...(resolution.issues ?? [])] : []
  let record: LookRecord | undefined
  if (!errors.length && resolution.kind === 'confirmed') {
    try {
      record = resolveFileLook(loaded).record
    } catch (error) {
      if (!(error instanceof LmfgError) || error.code === 'look.parse_failed')
        throw error
      errors.push(error.message)
    }
  }
  return {
    path: loaded.absolutePath,
    format: loaded.format,
    ...(record?.provenance.authored_for === 'adobe-camera-raw' && {
      authored_for: record.provenance.authored_for,
      base_rendering: record.provenance.base_rendering,
    }),
    ...((loaded.format === 'adobe-xmp' ||
      parsed.lumixPhotoStyle === 'VLOG') && {
      contract_source: 'format-rule' as const,
    }),
    filename: loaded.filename,
    sha256: loaded.sha256,
    byte_size: loaded.bytes.byteLength,
    title: parsed.title,
    size: parsed.size,
    domain_min: parsed.domainMin,
    domain_max: parsed.domainMax,
    comments: parsed.comments,
    valid: errors.length === 0,
    validation_errors: errors,
    resolution: resolutionToOutput(resolution),
    candidates: candidates(resolution),
    look_sha256: record?.look_sha256 ?? null,
    contract: record?.identity.contract ?? null,
    assumptions: record?.provenance.assumptions ?? [],
  }
}

/** Reapply the effective contract recorded in the verified descriptor. */
export function contractInputFromLook({
  role,
  input,
  output,
}: LookContract): LutContractInput {
  return {
    role,
    input_gamut: input.gamut,
    input_transfer: input.transfer,
    input_range: input.range,
    output_gamut: output.gamut,
    output_transfer: output.transfer,
    output_range: output.range,
  }
}
