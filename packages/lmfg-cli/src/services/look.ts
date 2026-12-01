import { Buffer } from 'node:buffer'
import type { FileHandle } from 'node:fs/promises'
import { open, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'

import type {
  ContractFile,
  IngestOutcome,
  IngestRefusal,
  LookFileFormat,
  ParsedLookSource,
  ResolvedLook,
} from '@lumaforge/look-compiler'
import {
  checkLookSourceSize,
  contractFileSelection,
  inspectLookSource,
  LOOK_SOURCE_PREFIX_BYTES,
  lookContractSelection,
  lookFileFormat,
  maxLookSourceBytes,
  parseLookSource,
  rebuildLook,
  resolveLookSource,
  storedContractFile,
} from '@lumaforge/look-compiler'
import type {
  CubeFormat,
  LookContract,
  LUTContractResolution,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  describeContractInput,
  isSupportedLUT,
} from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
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

/** The CLI's error for an ingest refusal of the source at `path`. */
function refusalError(
  refusal: IngestRefusal,
  path: string,
  format?: LookFileFormat,
): LmfgError {
  const candidates = refusal.candidates?.map(storedContractFile)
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
    case 'source-mismatch':
      return new LmfgError('look.identity_mismatch', {
        message: refusal.message,
        details: {
          expected_sha256: refusal.expectedSha256,
          actual_sha256: refusal.actualSha256,
        },
      })
    case 'identity-mismatch':
      return new LmfgError('look.identity_mismatch', {
        message: refusal.message,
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

/** Read and hash a look source in the format it declares or shows. */
async function readLookSource(
  path: string,
  cwd: string,
  options: { format?: string; recordedFormat?: LookFileFormat } = {},
) {
  const absolutePath = resolve(cwd, path)
  const filename = basename(absolutePath)
  const declared = options.recordedFormat ?? options.format
  const explicit =
    declared === undefined
      ? undefined
      : accept(lookFileFormat(filename, { declared }), absolutePath)
  const file = await openLookSource(absolutePath)
  try {
    // A missing file is reported as missing once its name could be a look:
    // a `.xmp` name stands in for the Camera Raw packet it cannot show.
    const format =
      explicit ??
      accept(
        lookFileFormat(
          filename,
          file
            ? { prefix: await readPrefix(file) }
            : /\.xmp$/i.test(filename)
              ? { declared: 'adobe-xmp' as const }
              : {},
        ),
        absolutePath,
      )
    if (!file)
      throw new LmfgError('file.not_found', {
        message: `Look source not found: ${absolutePath}`,
      })
    const source = await readAndHash(file, absolutePath, format)
    return { absolutePath, filename, format, ...source }
  } finally {
    await file?.close()
  }
}

export async function loadLookFile(
  path: string,
  cwd: string,
  options: { format?: string; recordedFormat?: LookFileFormat } = {},
): Promise<LoadedLookFile> {
  const read = await readLookSource(path, cwd, options)
  return parseLookBytes(
    read.absolutePath,
    read.filename,
    read.bytes,
    read.sha256,
    read.format,
    options.recordedFormat,
  )
}

/**
 * Rebuild a stored look from the source file beside its record, refusing
 * bytes, a format or a contract that no longer give the recorded look.
 */
export async function rebuildStoredLook(
  record: LookRecord,
  sourcePath: string,
  cwd: string,
): Promise<ResolvedLook & { loaded: LoadedLookFile }> {
  const recorded = record.provenance.source
  const read = await readLookSource(sourcePath, cwd, {
    recordedFormat: recorded.kind === 'file' ? recorded.format : undefined,
  })
  const { look, contract, parsed } = accept(
    await rebuildLook(record, read),
    read.absolutePath,
    read.format,
  )
  return {
    look,
    record,
    contract,
    loaded: { ...parsed, absolutePath: read.absolutePath },
  }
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
  contractInput?: ContractFile,
): ResolvedLook {
  return accept(
    resolveLookSource(loaded, {
      ...(contractInput && { contract: contractFileSelection(contractInput) }),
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
    candidates: inspection.candidates.map(storedContractFile),
    look_sha256: record?.look_sha256 ?? null,
    contract: record?.identity.contract ?? null,
    assumptions: record?.provenance.assumptions ?? [],
  }
}
