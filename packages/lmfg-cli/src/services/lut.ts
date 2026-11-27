import { readFile, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import type {
  Look,
  LookAssumption,
  LUTContractResolution,
  LUTContractSelection,
  ParsedLUT,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildStoredContractSelection,
  createTableLook,
  describeContractInput,
  getLUTColorProfile,
  isSupportedLUT,
  parseCubeLUT,
  resolveColorGamutId,
  resolveTransferFunctionId,
  validateLUT,
} from '@lumaforge/luma-color-runtime'
import type { LutLocalFileIdentity } from '@lumaforge/render-engine/manifest'
import {
  lutIdentityFromProfile,
  sha256Hex,
} from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput, LutReference } from '../schemas/params'
import { LutContractInputSchema } from '../schemas/params'
import type {
  LutContractInferResult,
  LutContractValidateResult,
  LutInspectResult,
  LutProfileOutput,
  LutResolutionOutput,
} from '../schemas/results'

export type LoadedLutFile = {
  absolutePath: string
  filename: string
  byteSize: number
  sha256: string
  content: string
  parsed: ParsedLUT
}

export type ResolvedLut = {
  loaded: LoadedLutFile
  contract: StoredLUTContractSelection
  source: 'metadata' | 'params'
  look: Look
  assumptions: readonly LookAssumption[]
  identity: LutLocalFileIdentity
}

const INFER_ACTION = (path: string) => `lmfg lut contract infer --lut ${path}`
const VALIDATE_ACTION = (path: string) =>
  `lmfg lut contract validate --lut ${path} --contract <contract.json>`

export async function loadLutFile(
  path: string,
  cwd: string,
): Promise<LoadedLutFile> {
  const absolutePath = resolve(cwd, path)
  const filename = basename(absolutePath)
  if (!isSupportedLUT(filename)) {
    throw new LmfgError('args.invalid', {
      message: `Only .cube LUT files are supported: ${filename}`,
    })
  }
  try {
    if (!(await stat(absolutePath)).isFile()) {
      throw new LmfgError('args.invalid', {
        message: `LUT path is not a file: ${absolutePath}`,
      })
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LmfgError('file.not_found', {
        message: `LUT file not found: ${absolutePath}`,
      })
    }
    throw error
  }
  const buffer = await readFile(absolutePath)
  const content = buffer.toString('utf8')
  let parsed: ParsedLUT
  try {
    parsed = parseCubeLUT(content, { sourceName: filename })
  } catch (error) {
    throw new LmfgError('lut.parse_failed', {
      message: `Failed to parse ${filename}: ${error instanceof Error ? error.message : String(error)}`,
      cause: error,
    })
  }
  return {
    absolutePath,
    filename,
    byteSize: buffer.byteLength,
    sha256: sha256Hex(
      new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    ),
    content,
    parsed,
  }
}

export function profileToOutput(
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

export function profileToContractInput(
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

export function resolutionToOutput(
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

function contractInputToSelection(
  input: LutContractInput,
): LUTContractSelection {
  return {
    inputProfile: input.input_profile,
    role: input.role,
    inputGamut: resolveColorGamutId(input.input_gamut),
    inputTransfer: resolveTransferFunctionId(input.input_transfer),
    inputRange: input.input_range,
    outputGamut: resolveColorGamutId(input.output_gamut),
    outputTransfer: resolveTransferFunctionId(input.output_transfer),
    outputRange: input.output_range,
  }
}

export type AppliedContract =
  | { ok: true; contract: StoredLUTContractSelection }
  | { ok: false; issues: string[] }

export function applyContractSelection(
  input: LutContractInput,
): AppliedContract {
  const selection = contractInputToSelection(input)
  const issues: string[] = []
  if (input.input_gamut && !selection.inputGamut)
    issues.push('Input gamut is unsupported.')
  if (input.input_transfer && !selection.inputTransfer)
    issues.push('Input transfer is unsupported.')
  if (input.output_gamut && !selection.outputGamut)
    issues.push('Output gamut is unsupported.')
  if (input.output_transfer && !selection.outputTransfer)
    issues.push('Output transfer is unsupported.')
  if (issues.length) return { ok: false, issues }
  const contract = buildStoredContractSelection(selection)
  if (!contract.ok)
    return {
      ok: false,
      issues: contract.issues.map((issue) => issue.message),
    }
  return { ok: true, contract: contract.value }
}

export function toLutIdentity(
  loaded: LoadedLutFile,
  profile: StoredLUTContractSelection,
): LutLocalFileIdentity {
  const result = lutIdentityFromProfile({
    filename: loaded.filename,
    sha256: loaded.sha256,
    profile,
  })
  if (result.identity) return result.identity
  if (result.failure.code === 'output-transfer-missing') {
    throw new LmfgError('lut.contract.incomplete', {
      message: 'Choose a LUT output contract before rendering.',
      retryable: true,
      suggestedNextActions: [INFER_ACTION(loaded.absolutePath)],
    })
  }
  throw new LmfgError('lut.contract.incomplete', {
    message: result.failure.reason,
    retryable: true,
    suggestedNextActions: [VALIDATE_ACTION(loaded.absolutePath)],
  })
}

export function resolveLutContract(
  loaded: LoadedLutFile,
  contractInput?: LutContractInput,
): ResolvedLut {
  const parsed = loaded.parsed
  let profile: StoredLUTContractSelection
  let source: ResolvedLut['source']
  if (contractInput) {
    const applied = applyContractSelection(contractInput)
    if (!applied.ok) {
      throw new LmfgError('lut.contract.invalid', {
        message: `LUT contract for ${loaded.filename} is invalid: ${applied.issues.join(' ')}`,
        retryable: true,
        suggestedNextActions: [INFER_ACTION(loaded.absolutePath)],
        details: { issues: applied.issues },
      })
    }
    profile = applied.contract
    source = 'params'
  } else {
    const resolution = loaded.parsed.profileResolution
    if (resolution.kind === 'confirmed') {
      profile = resolution.contract
      source = 'metadata'
    } else if (resolution.kind === 'unsupported-output') {
      throw new LmfgError('lut.contract.unsupported_output', {
        message: `${loaded.filename} declares an output space that cannot be rendered to sRGB JPEG.`,
        details: { resolution: resolutionToOutput(resolution) },
      })
    } else {
      throw new LmfgError('lut.contract.incomplete', {
        message: `${loaded.filename} has no confirmed color contract. Pass params.lut.contract (or --contract).`,
        retryable: true,
        suggestedNextActions: [INFER_ACTION(loaded.absolutePath)],
        details: { resolution: resolutionToOutput(resolution) },
      })
    }
  }
  const result = createTableLook(parsed, profile)
  if (!result.ok) {
    const unsupported = result.issues[0]
    throw new LmfgError(
      unsupported.code === 'output-transfer-linear'
        ? 'lut.contract.unsupported_output'
        : 'lut.contract.incomplete',
      {
        message: unsupported.message,
        retryable: true,
        suggestedNextActions: [VALIDATE_ACTION(loaded.absolutePath)],
      },
    )
  }
  const identity = toLutIdentity(loaded, profile)
  return {
    loaded,
    contract: profile,
    source,
    look: result.look,
    assumptions: result.assumptions,
    identity,
  }
}

export async function resolveLutForParams(
  reference: LutReference | null,
  cwd: string,
): Promise<ResolvedLut | null> {
  if (!reference) return null
  const loaded = await loadLutFile(reference.path, cwd)
  return resolveLutContract(loaded, reference.contract)
}

export function inspectLut(loaded: LoadedLutFile): LutInspectResult {
  const validation = validateLUT(loaded.parsed)
  return {
    path: loaded.absolutePath,
    filename: loaded.filename,
    sha256: loaded.sha256,
    byte_size: loaded.byteSize,
    title: loaded.parsed.title,
    size: loaded.parsed.size,
    domain_min: loaded.parsed.domainMin,
    domain_max: loaded.parsed.domainMax,
    comments: loaded.parsed.comments,
    fingerprint: loaded.parsed.fingerprint,
    valid: validation.valid,
    validation_errors: validation.errors,
    resolution: resolutionToOutput(loaded.parsed.profileResolution),
  }
}

export function inferContract(loaded: LoadedLutFile): LutContractInferResult {
  const resolution = loaded.parsed.profileResolution
  const base = {
    path: loaded.absolutePath,
    sha256: loaded.sha256,
    resolution: resolutionToOutput(resolution),
  }
  if (resolution.kind === 'confirmed') {
    const contract = profileToContractInput(resolution.contract)
    return {
      ...base,
      complete: true,
      contract,
      suggested_contracts: [contract],
      message: `Contract confirmed from ${resolution.confidence} metadata.`,
    }
  }
  if (resolution.kind === 'recommended') {
    return {
      ...base,
      complete: false,
      contract: null,
      suggested_contracts: resolution.recommendations.map((p) =>
        profileToContractInput(p, p.id),
      ),
      message:
        'Pass one of suggested_contracts as params.lut.contract (or --contract) after confirming the camera log profile.',
    }
  }
  if (resolution.kind === 'unsupported-output') {
    return {
      ...base,
      complete: false,
      contract: null,
      suggested_contracts: resolution.recommendations.map((p) =>
        profileToContractInput(p, p.id),
      ),
      message:
        'This LUT appears to target a log/technical output space; only display-referred outputs can be exported.',
    }
  }
  return {
    ...base,
    complete: false,
    contract: null,
    suggested_contracts: [],
    message: 'No profile hints were found; specify the contract explicitly.',
  }
}

export function validateContract(
  loaded: LoadedLutFile,
  input: LutContractInput,
): LutContractValidateResult {
  const applied = applyContractSelection(input)
  if (!applied.ok) {
    return {
      path: loaded.absolutePath,
      sha256: loaded.sha256,
      valid: false,
      issues: applied.issues,
      contract: input,
      profile: null,
      export_supported: false,
      export_reason: applied.issues[0] ?? null,
    }
  }
  const result = createTableLook(loaded.parsed, applied.contract)
  let exportReason: string | null = result.ok ? null : result.issues[0].message
  if (!exportReason) {
    try {
      toLutIdentity(loaded, applied.contract)
    } catch (error) {
      exportReason = error instanceof Error ? error.message : String(error)
    }
  }
  return {
    path: loaded.absolutePath,
    sha256: loaded.sha256,
    valid: true,
    issues: [],
    contract: profileToContractInput(applied.contract),
    profile: profileToOutput(applied.contract),
    export_supported: exportReason === null,
    export_reason: exportReason,
  }
}

/**
 * Rebuild the contract selection recorded in a manifest LUT identity so a
 * replay resolves exactly the same effective color contract.
 */
export type EffectiveLutRanges = {
  input_range?: string
  output_range?: string
}

function replayRange(
  recorded: string,
  effective: string | undefined,
  label: 'input' | 'output',
): 'full' | 'legal' {
  if (recorded === 'full' || recorded === 'legal') return recorded
  if (effective === 'full' || effective === 'legal') return effective
  throw new LmfgError('lut.contract.incomplete', {
    message: `The manifest records an unspecified LUT ${label} range and no effective range to replay; re-export with an explicit contract.`,
  })
}

export function contractInputFromIdentity(
  identity: LutLocalFileIdentity,
  effective: EffectiveLutRanges = {},
): LutContractInput {
  return LutContractInputSchema.parse({
    role: identity.output_contract.role ?? 'combined-look-output',
    input_gamut: identity.input_contract.gamut,
    input_transfer: identity.input_contract.transfer,
    input_range: replayRange(
      identity.input_contract.range,
      effective.input_range,
      'input',
    ),
    output_gamut: identity.output_contract.gamut,
    output_transfer: identity.output_contract.transfer,
    output_range: replayRange(
      identity.output_contract.range,
      effective.output_range,
      'output',
    ),
  })
}
