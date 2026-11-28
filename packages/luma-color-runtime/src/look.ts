import type { ColorGamutId } from './constants'
import type { ParsedLUT } from './cube-parser'
import { SUPPORTED_LUT_SIZES } from './cube-parser'
import type { TransferFunctionId } from './log-encoding'
import { isHdrTransfer, isSceneLogTransfer } from './log-encoding'
import {
  buildStoredContractSelection,
  hasDisplayLikeInput,
  isLUTRole,
  resolveColorGamutId,
  resolveTransferFunctionId,
} from './lut-contract'
import { getGamutMatrix } from './matrix'
import { isRecord } from './record'
import type { LUTRole } from './registry'
import type { LUTContractSelection, StoredLUTContractSelection } from './types'

export interface LookSignal {
  readonly gamut: ColorGamutId
  readonly transfer: TransferFunctionId
  readonly range: 'full' | 'legal'
}

export interface LookContract {
  readonly role: LUTRole
  readonly input: LookSignal
  readonly output: LookSignal
}

export interface TableLookOperator {
  readonly kind: 'table3d'
  readonly size: number
  readonly domainMin: readonly [number, number, number]
  readonly domainMax: readonly [number, number, number]
  readonly data: Float32Array
}

export type LookOperator = TableLookOperator

export interface Look {
  readonly contract: LookContract
  readonly operator: LookOperator
}

export type LookAssumption = 'input-range-assumed-full'
export interface LookIssue {
  readonly code:
    'unsupported-contract' | UnsupportedLUTOutputCause | 'invalid-table'
  readonly message: string
}

export type LookResult =
  | { ok: true; look: Look; assumptions: readonly LookAssumption[] }
  | { ok: false; issues: readonly LookIssue[] }

export const DISPLAY_BASE_RENDERING = 'linear-clip-srgb'

const PROPHOTO_TO_SRGB_MATRIX = getGamutMatrix('prophoto-rgb', 'srgb-rec709')

/** The edited scene (linear ProPhoto) as SDR display light, at or above zero. */
export function writeBaseDisplayLinear(
  sceneR: number,
  sceneG: number,
  sceneB: number,
  out: [number, number, number],
) {
  out[0] = Math.max(
    0,
    PROPHOTO_TO_SRGB_MATRIX[0] * sceneR +
      PROPHOTO_TO_SRGB_MATRIX[1] * sceneG +
      PROPHOTO_TO_SRGB_MATRIX[2] * sceneB,
  )
  out[1] = Math.max(
    0,
    PROPHOTO_TO_SRGB_MATRIX[3] * sceneR +
      PROPHOTO_TO_SRGB_MATRIX[4] * sceneG +
      PROPHOTO_TO_SRGB_MATRIX[5] * sceneB,
  )
  out[2] = Math.max(
    0,
    PROPHOTO_TO_SRGB_MATRIX[6] * sceneR +
      PROPHOTO_TO_SRGB_MATRIX[7] * sceneG +
      PROPHOTO_TO_SRGB_MATRIX[8] * sceneB,
  )
}

export interface LookRenditions {
  readonly sdr:
    'look-output' | typeof DISPLAY_BASE_RENDERING | 'bt2390-eetf-maxrgb'
  readonly hdr: 'none' | 'scene-light' | 'display-light'
}

/** A LUT's output transfer: the declared one, or a display look's input. */
export function resolveEffectiveLUTOutputTransfer(
  profile: StoredLUTContractSelection,
): TransferFunctionId | undefined {
  if (profile.outputTransfer) return profile.outputTransfer

  if (profile.role === 'display-look') return profile.inputTransfer

  return undefined
}

/** The contract gap behind an `UnsupportedLUTOutputReason`. */
export type UnsupportedLUTOutputCause =
  'output-range-unknown' | 'output-profile-missing' | 'output-transfer-linear'

/**
 * Why a confirmed LUT profile cannot feed full-resolution JPEG export:
 * `incomplete-output` while its output still has to be stated, and
 * `unsupported-output` when the output it states cannot be encoded. `cause`
 * names the gap, so previews and protocol adapters report it without
 * restating these rules.
 */
export interface UnsupportedLUTOutputReason {
  code: 'incomplete-output' | 'unsupported-output'
  cause: UnsupportedLUTOutputCause
  message: string
}

const LINEAR_OUTPUT_REASON: UnsupportedLUTOutputReason = {
  code: 'unsupported-output',
  cause: 'output-transfer-linear',
  message:
    'This LUT output transfer is not supported by full-resolution JPEG export.',
}

function resolveLookOutput(
  profile: StoredLUTContractSelection,
): LookSignal | UnsupportedLUTOutputReason {
  const gamut = profile.outputGamut ?? profile.inputGamut
  const transfer = resolveEffectiveLUTOutputTransfer(profile)
  const range = profile.outputRange ?? 'full'
  if (range === 'unknown') {
    return {
      code: 'incomplete-output',
      cause: 'output-range-unknown',
      message:
        'This LUT output range must be explicit before full-resolution JPEG export.',
    }
  }

  if (
    !transfer ||
    (profile.role !== 'display-look' &&
      (!profile.outputGamut || !profile.outputTransfer || !profile.outputRange))
  ) {
    return {
      code: 'incomplete-output',
      cause: 'output-profile-missing',
      message: 'Choose a LUT output profile before full-resolution export.',
    }
  }

  if (transfer === 'linear') return { ...LINEAR_OUTPUT_REASON }

  return { gamut, transfer, range }
}

export function resolveUnsupportedLUTOutputReason(
  profile: StoredLUTContractSelection,
): UnsupportedLUTOutputReason | undefined {
  const output = resolveLookOutput(profile)
  return 'cause' in output ? output : undefined
}

const typedArrayPrototype = Object.getPrototypeOf(Float32Array.prototype)

// Read the typed-array brand from its intrinsic getter across browser realms.
function isFloat32Array(data: unknown): data is Float32Array {
  return (
    ArrayBuffer.isView(data) &&
    Reflect.get(typedArrayPrototype, Symbol.toStringTag, data) ===
      'Float32Array'
  )
}

export function validateLUT(lut: unknown): {
  valid: boolean
  errors: string[]
} {
  if (!isRecord(lut))
    return { valid: false, errors: ['A LUT table is required.'] }
  const { size, data, domainMin, domainMax } = lut
  if (typeof size !== 'number')
    return { valid: false, errors: ['LUT size must be a number.'] }
  const errors: string[] = []

  if (!SUPPORTED_LUT_SIZES.includes(size)) {
    errors.push(
      `Unsupported LUT size: ${size}. Only 17, 33, and 65 are allowed in phase 1.`,
    )
  }

  if (
    !Array.isArray(domainMin) ||
    !Array.isArray(domainMax) ||
    domainMin.length !== 3 ||
    domainMax.length !== 3 ||
    [0, 1, 2].some(
      (channel) =>
        !Number.isFinite(domainMin[channel]) ||
        !Number.isFinite(domainMax[channel]) ||
        domainMin[channel] >= domainMax[channel],
    )
  ) {
    errors.push(
      'Every LUT domain minimum must be finite and below its finite maximum.',
    )
  }

  if (!isFloat32Array(data)) {
    errors.push('LUT samples must be a Float32Array.')
    return { valid: false, errors }
  }

  const expectedLength = size * size * size * 3
  if (data.length !== expectedLength) {
    errors.push(
      `Data length mismatch: expected ${expectedLength}, got ${data.length}`,
    )
  }

  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i])) {
      errors.push(`Invalid value at index ${i}: ${data[i]}`)
      break
    }
  }

  return { valid: errors.length === 0, errors }
}

function isLookSignal(value: unknown): value is LookSignal {
  return (
    isRecord(value) &&
    typeof value.gamut === 'string' &&
    typeof value.transfer === 'string' &&
    resolveColorGamutId(value.gamut) === value.gamut &&
    resolveTransferFunctionId(value.transfer) === value.transfer &&
    (value.range === 'full' || value.range === 'legal')
  )
}

/**
 * Validate the effective contract and the actual samples, including on a look
 * supplied by a JavaScript caller or changed since construction.
 */
export function validateLook(look: unknown): readonly LookIssue[] {
  if (!isRecord(look) || !isRecord(look.contract)) {
    return [
      {
        code: 'unsupported-contract',
        message: 'A look requires a color contract.',
      },
    ]
  }
  const { role, input, output } = look.contract
  if (!isLUTRole(role) || !isLookSignal(input) || !isLookSignal(output)) {
    return [
      {
        code: 'unsupported-contract',
        message:
          'A look requires a supported role and canonical input and output signals.',
      },
    ]
  }
  if (
    role === 'display-look' &&
    !hasDisplayLikeInput({
      inputGamut: input.gamut,
      inputTransfer: input.transfer,
    })
  ) {
    return [
      {
        code: 'unsupported-contract',
        message: 'Display-look LUT input must be display-like.',
      },
    ]
  }
  if (output.transfer === 'linear') {
    return [
      {
        code: LINEAR_OUTPUT_REASON.cause,
        message: LINEAR_OUTPUT_REASON.message,
      },
    ]
  }
  const operator = look.operator
  if (!isRecord(operator) || operator.kind !== 'table3d')
    return [
      {
        code: 'invalid-table',
        message: 'A table3d look operator is required.',
      },
    ]
  return validateLUT(operator).errors.map((message) => ({
    code: 'invalid-table',
    message,
  }))
}

export function createTableLook(
  table: Pick<ParsedLUT, 'size' | 'domainMin' | 'domainMax' | 'data'>,
  selection: LUTContractSelection,
): LookResult {
  const stored = buildStoredContractSelection(selection)
  if (!stored.ok) return stored

  const declared = stored.value
  const output = resolveLookOutput(declared)
  if ('cause' in output)
    return {
      ok: false,
      issues: [{ code: output.cause, message: output.message }],
    }
  const look: Look = {
    contract: {
      role: declared.role,
      input: {
        gamut: declared.inputGamut,
        transfer: declared.inputTransfer,
        range: declared.inputRange === 'legal' ? 'legal' : 'full',
      },
      output,
    },
    operator: {
      kind: 'table3d',
      size: table?.size,
      data: table?.data,
      domainMin: table?.domainMin,
      domainMax: table?.domainMax,
    },
  }
  const issues = validateLook(look)
  if (issues.length) return { ok: false, issues }
  return {
    ok: true,
    look,
    assumptions:
      declared.inputRange === 'unknown' ? ['input-range-assumed-full'] : [],
  }
}

/** The SDR and HDR pictures defined by a confirmed contract, at any strength. */
export function resolveLookRenditions(
  look: Pick<Look, 'contract'> | null,
): LookRenditions {
  if (look) {
    const { role, output } = look.contract
    if (isHdrTransfer(output.transfer))
      return { sdr: 'bt2390-eetf-maxrgb', hdr: 'display-light' }
    if (role !== 'scene-creative' || !isSceneLogTransfer(output.transfer)) {
      return { sdr: 'look-output', hdr: 'none' }
    }
  }
  return { sdr: DISPLAY_BASE_RENDERING, hdr: 'scene-light' }
}
