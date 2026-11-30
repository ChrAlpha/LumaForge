import { Buffer } from 'node:buffer'
import type { FileHandle } from 'node:fs/promises'
import { open, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'

import type {
  IngestOutcome,
  IngestRefusal,
  LookFileFormat,
  ParsedLookSource,
  ResolvedLook,
} from '@lumaforge/look-compiler'
import {
  checkLookSourceSize,
  inspectLookSource,
  LOOK_SOURCE_PREFIX_BYTES,
  lookContractSelection,
  lookFileFormat,
  maxLookSourceBytes,
  parseLookSource,
  resolveLookSource,
} from '@lumaforge/look-compiler'
import type {
  CubeFormat,
  LookContract,
  LUTContractResolution,
  StoredLUTContractSelection,
  UncheckedContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  describeContractInput,
  isSupportedLUT,
} from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput } from '../schemas/params'
import { LutContractInputSchema } from '../schemas/params'
import type {
  LookInspectResult,
  LutProfileOutput,
  LutResolutionOutput,
} from '../schemas/results'

/** A parsed look source and the path it was read from. */
export type LoadedLookFile = ParsedLookSource & { absolutePath: string }

const inspectAction = (path: string) => `lmfg look inspect "${path}"`
export const repairAction = 'Repair or replace the .cube file.'
const repairRecipeAction = 'Repair the lumaforge.recipe.v1 document.'
const repairXmpAction =
  'Supply a Camera Raw Look profile containing only a supported RGB table.'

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

/** A candidate contract in the CLI's contract input shape. */
function candidateInput(
  contract: StoredLUTContractSelection,
): LutContractInput {
  return LutContractInputSchema.parse({
    role: contract.role,
    ...(contract.inputProfile ? { input_profile: contract.inputProfile } : {}),
    input_gamut: contract.inputGamut,
    input_transfer: contract.inputTransfer,
    input_range: contract.inputRange,
    ...(contract.outputGamut ? { output_gamut: contract.outputGamut } : {}),
    ...(contract.outputTransfer
      ? { output_transfer: contract.outputTransfer }
      : {}),
    ...(contract.outputRange ? { output_range: contract.outputRange } : {}),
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

/** The color runtime's selection for the fields a contract input states. */
function contractSelection(
  input: LutContractInput,
): UncheckedContractSelection {
  return {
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
  }
}

/** The CLI's error for an ingest refusal of the source at `path`. */
function refusalError(
  refusal: IngestRefusal,
  path: string,
  format?: LookFileFormat,
): LmfgError {
  const candidates = refusal.candidates?.map(candidateInput)
  switch (refusal.code) {
    case 'format-unsupported':
      return new LmfgError('look.format_unsupported', {
        message: refusal.message,
        ...(refusal.maxBytes !== undefined && {
          details: { max_bytes: refusal.maxBytes },
        }),
      })
    case 'look-record':
      return new LmfgError('look.format_unsupported', {
        message: refusal.message,
        suggestedNextActions: [
          `lmfg look show "${path}"`,
          `lmfg look compile "${path}" --target <target>`,
        ],
      })
    case 'parse-failed':
      return new LmfgError('look.parse_failed', {
        message: refusal.message,
        suggestedNextActions: [
          format === 'recipe'
            ? repairRecipeAction
            : format === 'adobe-xmp'
              ? repairXmpAction
              : repairAction,
        ],
        ...((refusal.issue !== undefined || refusal.issues !== undefined) && {
          details: {
            ...(refusal.issue !== undefined && { issue: refusal.issue }),
            ...(refusal.issues !== undefined && { issues: refusal.issues }),
          },
        }),
        cause: refusal.cause,
      })
    case 'contract-invalid':
      return new LmfgError('look.contract.invalid', {
        message: refusal.message,
        retryable: true,
        suggestedNextActions: [inspectAction(path)],
        details: { issues: refusal.issues, candidates },
      })
    case 'contract-conflict':
      return new LmfgError('look.contract.invalid', {
        message: refusal.message,
        details: { candidates },
      })
    case 'contract-incomplete':
    case 'unsupported-output':
      return new LmfgError(
        refusal.code === 'unsupported-output'
          ? 'look.contract.unsupported_output'
          : 'look.contract.incomplete',
        {
          message: refusal.message,
          retryable: true,
          suggestedNextActions: [inspectAction(path)],
          details: refusal.resolution
            ? {
                resolution: resolutionToOutput(refusal.resolution),
                candidates,
              }
            : { issues: refusal.issues, candidates },
        },
      )
  }
}

function accept<T>(
  outcome: IngestOutcome<T>,
  path: string,
  format?: LookFileFormat,
): T {
  if (!outcome.ok) throw refusalError(outcome.refusal, path, format)
  return outcome.value
}

async function readPrefix(file: FileHandle): Promise<Uint8Array> {
  const prefix = Buffer.alloc(LOOK_SOURCE_PREFIX_BYTES)
  const { bytesRead } = await file.read(prefix, 0, prefix.length, 0)
  return prefix.subarray(0, bytesRead)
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

async function readAndHash(
  file: FileHandle,
  path: string,
  format?: LookFileFormat,
) {
  const limit = format === undefined ? null : maxLookSourceBytes(format)
  let bytes: Uint8Array
  if (limit === null || format === undefined) bytes = await file.readFile()
  else {
    accept(checkLookSourceSize(format, (await file.stat()).size), path)
    // The end offset is inclusive. Reading one extra byte detects a file
    // that grows past the limit after stat without admitting a truncated packet.
    bytes = await buffer(
      file.createReadStream({ autoClose: false, start: 0, end: limit }),
    )
    accept(checkLookSourceSize(format, bytes.length), path)
  }
  return { bytes, sha256: sha256Hex(bytes) }
}

/** Read and hash one snapshot. An absent source has no bytes to verify. */
export async function readLookSourceBytes(path: string) {
  const file = await openLookSource(path)
  if (!file) return null
  try {
    return await readAndHash(file, path)
  } finally {
    await file.close()
  }
}

export async function loadLookFile(
  path: string,
  cwd: string,
  options: {
    format?: string
    recordedFormat?: LookFileFormat
    expectedSha256?: string
  } = {},
): Promise<LoadedLookFile> {
  const absolutePath = resolve(cwd, path)
  const filename = basename(absolutePath)
  const declared = options.recordedFormat ?? options.format
  const explicit =
    declared === undefined
      ? undefined
      : accept(lookFileFormat(filename, { declared }), absolutePath)
  const file = await openLookSource(absolutePath)
  let format: LookFileFormat
  let source: Awaited<ReturnType<typeof readAndHash>>
  try {
    // A missing file is reported as missing once its name could be a look:
    // a `.xmp` name stands in for the Camera Raw packet it cannot show.
    format =
      explicit ??
      accept(
        lookFileFormat(
          filename,
          file
            ? { prefix: await readPrefix(file) }
            : /\.xmp$/i.test(filename)
              ? { declared: 'adobe-xmp' }
              : {},
        ),
        absolutePath,
      )
    if (!file)
      throw new LmfgError('file.not_found', {
        message: `Look source not found: ${absolutePath}`,
      })
    source = await readAndHash(file, absolutePath, format)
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

/** Parse the same bytes the local reader or fetch verifier hashed. */
export async function parseLookBytes(
  absolutePath: string,
  filename: string,
  bytes: Uint8Array,
  sha256: string,
  format: LookFileFormat,
  recordedFormat?: LookFileFormat,
): Promise<LoadedLookFile> {
  const parsed = accept(
    await parseLookSource({ filename, sha256, bytes }, format, {
      reopen: recordedFormat !== undefined,
    }),
    absolutePath,
    format,
  )
  return { ...parsed, absolutePath }
}

export function resolveFileLook(
  loaded: LoadedLookFile,
  contractInput?: LutContractInput,
): ResolvedLook {
  return accept(
    resolveLookSource(loaded, {
      ...(contractInput && { contract: contractSelection(contractInput) }),
    }),
    loaded.absolutePath,
    loaded.format,
  )
}

/** Rebuild a stored or recorded look under the contract its record states. */
export function resolveRecordedLook(
  loaded: LoadedLookFile,
  contract: LookContract,
): ResolvedLook {
  return accept(
    resolveLookSource(loaded, { contract: lookContractSelection(contract) }),
    loaded.absolutePath,
    loaded.format,
  )
}

export function inspectLook(loaded: LoadedLookFile): LookInspectResult {
  const inspection = accept(
    inspectLookSource(loaded),
    loaded.absolutePath,
    loaded.format,
  )
  const { record } = inspection
  return {
    path: loaded.absolutePath,
    format: inspection.format,
    ...(inspection.authoredFor && {
      authored_for: inspection.authoredFor,
      base_rendering: inspection.baseRendering,
    }),
    ...(inspection.contractSource && {
      contract_source: inspection.contractSource,
    }),
    filename: inspection.filename,
    sha256: inspection.sha256,
    byte_size: inspection.byteSize,
    title: inspection.title,
    size: inspection.size,
    domain_min: [...inspection.domainMin],
    domain_max: [...inspection.domainMax],
    comments: [...inspection.comments],
    valid: inspection.validationErrors.length === 0,
    validation_errors: [...inspection.validationErrors],
    resolution: resolutionToOutput(inspection.resolution),
    candidates: inspection.candidates.map(candidateInput),
    look_sha256: record?.look_sha256 ?? null,
    contract: record?.identity.contract ?? null,
    assumptions: record?.provenance.assumptions ?? [],
  }
}
