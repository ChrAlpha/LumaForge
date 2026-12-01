import type {
  ColorGamutId,
  LUTColorProfile,
  SignalRange,
  StoredLUTContractSelection,
  TransferFunctionId,
} from '@lumaforge/luma-color-runtime'
import {
  describeContractInput,
  getLUTColorProfile,
  hasCompleteOutputContract,
  hasDisplayLikeInput,
  resolveUnsupportedLUTOutputReason,
} from '@lumaforge/luma-color-runtime'

import type { LookContractState } from './active-look'

/**
 * What a LUT contract delivers on its output side. A display look on
 * display-like input implies its own display output; any other profile needs
 * all three output fields declared before it can be applied.
 */
export type LUTContractOutput =
  | { kind: 'missing' }
  | {
      kind: 'declared' | 'display-implied'
      gamut: ColorGamutId
      transfer: TransferFunctionId
      range: SignalRange
    }

export type KnownLUTContractOutput = Exclude<
  LUTContractOutput,
  { kind: 'missing' }
>

/** A contract in force, as the profile a picker shows and starts from. */
export function getResolvedProfile(
  contract: StoredLUTContractSelection,
): LUTColorProfile {
  const { inputProfile, ...fields } = contract
  const input = inputProfile ? getLUTColorProfile(inputProfile) : undefined
  // A display name derived from the signals can coincide with a registry ID.
  // Only a named contract carries that ID back to a choice.
  return {
    aliases: [],
    ...input,
    ...fields,
    label: describeContractInput(contract).label,
    id: inputProfile ?? '',
  }
}

export function describeLUTContractOutput(
  profile: LUTColorProfile,
): LUTContractOutput {
  const { outputGamut, outputTransfer, outputRange } = profile
  if (outputGamut && outputTransfer && outputRange) {
    return {
      kind: 'declared',
      gamut: outputGamut,
      transfer: outputTransfer,
      range: outputRange,
    }
  }
  if (
    !outputGamut &&
    !outputTransfer &&
    !outputRange &&
    profile.role === 'display-look' &&
    hasDisplayLikeInput(profile)
  ) {
    return {
      kind: 'display-implied',
      gamut: profile.inputGamut,
      transfer: profile.inputTransfer,
      range: 'full',
    }
  }
  return { kind: 'missing' }
}

export function hasDeclaredExecutableOutput(suggestion: LUTColorProfile) {
  return (
    hasCompleteOutputContract(suggestion) &&
    !resolveUnsupportedLUTOutputReason(suggestion)
  )
}

export type LUTContractView =
  | {
      status: 'confirmed'
      profile: LUTColorProfile
      output: KnownLUTContractOutput
    }
  | { status: 'incomplete-output'; profile: LUTColorProfile }
  | {
      status: 'recommended'
      recommendation: LUTColorProfile
      recommendations: LUTColorProfile[]
      completesContract: boolean
    }
  | { status: 'unknown'; issues?: readonly string[] }
  | { status: 'unsupported-output'; recommendations: LUTColorProfile[] }

export function deriveLUTContractView(
  state: LookContractState | null,
): LUTContractView {
  if (!state) return { status: 'unknown' }
  if (state.contract) {
    const resolved = getResolvedProfile(state.contract)
    const output = describeLUTContractOutput(resolved)
    if (output.kind === 'missing') {
      return { status: 'incomplete-output', profile: resolved }
    }
    return { status: 'confirmed', profile: resolved, output }
  }

  const { declared } = state
  if (declared.kind === 'unknown' && declared.issues?.length) {
    return { status: 'unknown', issues: declared.issues }
  }
  if (declared.kind === 'unsupported-output') {
    return {
      status: 'unsupported-output',
      recommendations: declared.recommendations,
    }
  }
  if (declared.kind === 'recommended' && declared.recommendations.length > 0) {
    const [recommendation] = declared.recommendations
    return {
      status: 'recommended',
      recommendation,
      recommendations: declared.recommendations,
      completesContract: hasDeclaredExecutableOutput(recommendation),
    }
  }

  return { status: 'unknown' }
}
