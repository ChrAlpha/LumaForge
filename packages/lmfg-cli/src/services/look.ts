import { readFile, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import type {
  CubeFormat,
  Look,
  LookContract,
  LUTContractResolution,
  ParsedLUT,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildCubeContractSelection,
  createTableLook,
  describeContractInput,
  getLUTColorProfile,
  isSupportedLUT,
  LumixPhotoStyleError,
  parseCubeLUT,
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

export type LoadedLookFile = {
  absolutePath: string
  filename: string
  sha256: string
  bytes: Uint8Array
  parsed: ParsedLUT
}

export type ResolvedLook = {
  look: Look
  record: LookRecord
}

const inspectAction = (path: string) => `lmfg look inspect "${path}"`
export const repairAction = 'Repair or replace the .cube file.'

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

/** Read and hash one snapshot. An absent source has no bytes to verify. */
export async function readLookSourceBytes(path: string) {
  try {
    if (!(await stat(path)).isFile()) {
      throw new LmfgError('args.invalid', {
        message: `Look source is not a file: ${path}`,
      })
    }
    const bytes = await readFile(path)
    return { bytes, sha256: sha256Hex(bytes) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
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
  const format = requireCubeFormat(
    filename,
    options.recordedFormat ?? options.format,
  )
  const source = await readLookSourceBytes(absolutePath)
  if (!source)
    throw new LmfgError('file.not_found', {
      message: `Look source not found: ${absolutePath}`,
    })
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
export function parseLookBytes(
  absolutePath: string,
  filename: string,
  bytes: Uint8Array,
  sha256: string,
  format?: string,
  recordedFormat?: FileFormat,
): LoadedLookFile {
  const cubeFormat = requireCubeFormat(filename, format)
  const content = new TextDecoder().decode(bytes)
  let parsed: ParsedLUT
  try {
    parsed = parseCubeLUT(content, {
      sourceName: filename,
      format: cubeFormat,
      recordedFormat: recordedFormat === undefined ? undefined : cubeFormat,
    })
    const table = validateLUT(parsed)
    if (!table.valid) throw new Error(table.errors.join(' '))
  } catch (error) {
    throw new LmfgError('look.parse_failed', {
      suggestedNextActions: [repairAction],
      ...(error instanceof LumixPhotoStyleError && {
        details: { issue: error.code },
      }),
      message: `Failed to parse ${filename}: ${error instanceof Error ? error.message : String(error)}`,
      cause: error,
    })
  }
  return {
    absolutePath,
    filename,
    sha256,
    bytes,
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

export function resolveFileLook(
  loaded: LoadedLookFile,
  contractInput?: LutContractInput,
): ResolvedLook {
  const { parsed } = loaded
  const resolution = parsed.profileResolution
  let profile: StoredLUTContractSelection
  if (contractInput) {
    const applied = applyContractSelection(
      contractInput,
      parsed.lumixPhotoStyle,
    )
    if (!applied.ok)
      throw new LmfgError('look.contract.invalid', {
        message: applied.issues.join(' '),
        retryable: true,
        suggestedNextActions: [inspectAction(loaded.absolutePath)],
        details: { issues: applied.issues, candidates: candidates(resolution) },
      })
    profile = applied.contract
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
        source: fileLookSource(
          loaded.filename,
          loaded.sha256,
          parsed.lumixPhotoStyle ? 'lumix-cube' : 'cube',
        ),
        ...(parsed.lumixPhotoStyle &&
          parsed.lumixPhotoStyle !== 'VLOG' && {
            authored_for: 'panasonic-photo-style',
          }),
        contract_source:
          parsed.lumixPhotoStyle === 'VLOG'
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
    format: parsed.lumixPhotoStyle ? 'lumix-cube' : 'cube',
    ...(parsed.lumixPhotoStyle === 'VLOG' && {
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
