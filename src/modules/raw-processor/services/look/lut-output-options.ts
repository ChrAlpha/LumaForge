import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { resolveUnsupportedLUTOutputReason } from '@lumaforge/luma-color-runtime'

import {
  composeLUTContractProfile,
  describeLUTContractOutput,
} from './lut-contract'
import { formatLUTContractOutput, groupByProfile } from './lut-contract-labels'

export type LUTOutputOption = {
  label: string
  gamut: LUTColorProfile['inputGamut']
  transfer: LUTColorProfile['inputTransfer']
  range: LUTColorProfile['inputRange']
  sourceProfile: LUTColorProfile
}

type LUTPickerValue = LUTColorProfile | LUTOutputOption

export type LUTPickerOption<T extends LUTPickerValue> = {
  key: string
  selected: boolean
  value: T
}

function isInput(value: LUTPickerValue): value is LUTColorProfile {
  return 'inputGamut' in value
}

function contractKey(value: LUTPickerValue) {
  return isInput(value)
    ? [
        value.role,
        value.inputGamut,
        value.inputTransfer,
        value.inputRange,
      ].join(':')
    : [value.gamut, value.transfer, value.range].join(':')
}

/** A picker row keeps the contract that gave it its key and pressed state. */
export function buildLUTPickerOptions<T extends LUTPickerValue>(
  suggestions: readonly T[],
  registry: readonly T[],
  selected?: T | null,
) {
  const selectedKey = selected && contractKey(selected)
  const seen = new Set<string>()
  function rows(values: readonly T[]) {
    const result: LUTPickerOption<T>[] = []
    for (const value of values) {
      const key = contractKey(value)
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ key, selected: key === selectedKey, value })
    }
    return result
  }
  const suggested = rows(suggestions)
  const groups = groupByProfile(rows(registry), ({ value }) =>
    isInput(value) ? value : value.sourceProfile,
  )
  return { suggested, groups, hasMatches: seen.size > 0 }
}

export function toProfileOutputOption(
  profile: LUTColorProfile,
): LUTOutputOption | undefined {
  const output = describeLUTContractOutput(profile)
  if (output.kind === 'missing') return undefined

  return {
    label:
      output.kind === 'declared'
        ? formatLUTContractOutput(output)
        : profile.label,
    gamut: output.gamut,
    transfer: output.transfer,
    range: output.range,
    sourceProfile: profile,
  }
}

export function toSearchOutputOption(
  profile: LUTColorProfile,
): LUTOutputOption {
  return {
    label: profile.label,
    gamut: profile.inputGamut,
    transfer: profile.inputTransfer,
    range: profile.inputRange,
    sourceProfile: profile,
  }
}

/**
 * Whether full-resolution export renders this output. The browser offers only
 * these; a LUT's declared output stays shown as declared even when export
 * refuses it, so the refusal can say why.
 */
export function isExportableOutputOption(
  option: LUTOutputOption,
  input?: LUTColorProfile | null,
): boolean {
  return !resolveUnsupportedLUTOutputReason(
    composeLUTOutputOption(option, input),
  )
}

export function composeLUTOutputOption(
  option: LUTOutputOption,
  input?: LUTColorProfile | null,
) {
  return composeLUTContractProfile(
    input ?? option.sourceProfile,
    toOutputCarrierProfile(option),
  )
}

export function toOutputCarrierProfile(
  option: LUTOutputOption,
): LUTColorProfile {
  return {
    ...option.sourceProfile,
    inputGamut: option.gamut,
    inputTransfer: option.transfer,
    inputRange: option.range,
    outputGamut: undefined,
    outputTransfer: undefined,
    outputRange: undefined,
  }
}
