import type { ColorGamutId } from './constants'
import type { ParsedLUT } from './cube-parser'
import { validateLUT } from './cube-parser'
import type { TransferFunctionId } from './log-encoding'
import { isHdrTransfer, isSceneLogTransfer } from './log-encoding'
import { buildStoredContractSelection } from './lut-contract'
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

export function resolveUnsupportedLUTOutputReason(
  profile: StoredLUTContractSelection,
): UnsupportedLUTOutputReason | undefined {
  if (profile.outputRange === 'unknown') {
    return {
      code: 'incomplete-output',
      cause: 'output-range-unknown',
      message:
        'This LUT output range must be explicit before full-resolution JPEG export.',
    }
  }

  if (
    profile.role !== 'display-look' &&
    (!profile.outputGamut || !profile.outputTransfer || !profile.outputRange)
  ) {
    return {
      code: 'incomplete-output',
      cause: 'output-profile-missing',
      message: 'Choose a LUT output profile before full-resolution export.',
    }
  }

  const effectiveOutputTransfer = resolveEffectiveLUTOutputTransfer(profile)
  if (!effectiveOutputTransfer) {
    return {
      code: 'incomplete-output',
      cause: 'output-profile-missing',
      message: 'Choose a LUT output profile before full-resolution export.',
    }
  }

  if (effectiveOutputTransfer === 'linear') {
    return {
      code: 'unsupported-output',
      cause: 'output-transfer-linear',
      message:
        'This LUT output transfer is not supported by full-resolution JPEG export.',
    }
  }

  return undefined
}

export function createTableLook(
  table: Pick<ParsedLUT, 'size' | 'domainMin' | 'domainMax' | 'data'>,
  selection: LUTContractSelection,
): LookResult {
  const stored = buildStoredContractSelection(selection)
  if (!stored.ok) return stored

  const declared = stored.value
  const gamut = declared.outputGamut ?? declared.inputGamut
  const transfer = resolveEffectiveLUTOutputTransfer(declared)
  const range = declared.outputRange ?? 'full'
  const refusal = resolveUnsupportedLUTOutputReason(declared)
  if (refusal)
    return {
      ok: false,
      issues: [{ code: refusal.cause, message: refusal.message }],
    }
  if (!transfer || range === 'unknown') {
    return {
      ok: false,
      issues: [
        {
          code: 'output-profile-missing',
          message: 'Choose a complete LUT output profile.',
        },
      ],
    }
  }
  const validation = validateLUT(table)
  if (!validation.valid) {
    return {
      ok: false,
      issues: validation.errors.map((message) => ({
        code: 'invalid-table',
        message,
      })),
    }
  }
  const { size, data, domainMin, domainMax } = table
  return {
    ok: true,
    look: {
      contract: {
        role: declared.role,
        input: {
          gamut: declared.inputGamut,
          transfer: declared.inputTransfer,
          range: declared.inputRange === 'legal' ? 'legal' : 'full',
        },
        output: { gamut, transfer, range },
      },
      operator: { kind: 'table3d', size, data, domainMin, domainMax },
    },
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
