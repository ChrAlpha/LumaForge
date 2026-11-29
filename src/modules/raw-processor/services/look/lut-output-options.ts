import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import {
  resolveUnsupportedLUTOutputReason,
  searchLUTColorProfiles,
} from '@lumaforge/luma-color-runtime'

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

function profileOf(value: LUTPickerValue) {
  return isInput(value) ? value : value.sourceProfile
}

function outputKey({
  gamut,
  transfer,
  range,
}: Pick<LUTOutputOption, 'gamut' | 'transfer' | 'range'>) {
  return [gamut, transfer, range].join(':')
}

function contractKey(value: LUTPickerValue) {
  return isInput(value)
    ? [
        value.role,
        value.inputGamut,
        value.inputTransfer,
        value.inputRange,
      ].join(':')
    : outputKey(value)
}

/** Equal file, registry and applied choices share the first row with that contract. */
export function buildLUTPickerOptions<T extends LUTPickerValue>(
  suggestions: readonly T[],
  registry: readonly T[],
  {
    applied,
    selected = applied,
    query = '',
  }: {
    applied?: T | null
    selected?: T | null
    query?: string
  } = {},
) {
  const appliedKey = applied && contractKey(applied)
  const selectedKey = selected && contractKey(selected)
  const seen = new Set<string>()

  function rows(values: readonly T[]) {
    // Keep the registry's search ranking. A pinned contract keeps its own
    // suggestion or registry row even when its label misses the search.
    let visible = values
    if (query.trim()) {
      const matches = searchLUTColorProfiles(query, values.map(profileOf))
      const rank = new Map(matches.map((profile, index) => [profile, index]))
      const rankOf = (value: T) => rank.get(profileOf(value)) ?? matches.length
      visible = values
        .filter((value) => {
          const key = contractKey(value)
          return (
            rank.has(profileOf(value)) ||
            key === appliedKey ||
            key === selectedKey
          )
        })
        .sort((left, right) => rankOf(left) - rankOf(right))
    }
    const result: LUTPickerOption<T>[] = []
    for (const value of visible) {
      const key = contractKey(value)
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ key, selected: key === selectedKey, value })
    }
    return result
  }
  const suggested = rows(suggestions)
  const retained = [applied, selected].filter((value) => value != null)
  const groups = groupByProfile(
    [...rows(registry), ...rows(retained)],
    ({ value }) => profileOf(value),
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
  if (input) {
    const output = describeLUTContractOutput(input)
    if (output.kind === 'declared' && outputKey(output) === outputKey(option))
      return input
  }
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
