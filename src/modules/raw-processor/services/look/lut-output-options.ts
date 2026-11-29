import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import {
  resolveUnsupportedLUTOutputReason,
  toLUTContractSelection,
} from '@lumaforge/luma-color-runtime'

import { composeLUTContractProfile, toSelectableContract } from './lut-contract'
import { getProfileOutputLabel, groupByProfile } from './lut-contract-labels'

export type LUTOutputOption = {
  id: string
  label: string
  gamut: LUTColorProfile['inputGamut']
  transfer: LUTColorProfile['inputTransfer']
  range: LUTColorProfile['inputRange']
  sourceProfile: LUTColorProfile
}

export function dedupeProfiles(
  profiles: LUTColorProfile[],
  alreadyShown: LUTColorProfile[] = [],
) {
  const contractKey = (profile: LUTColorProfile) =>
    JSON.stringify(toLUTContractSelection(profile))
  const seen = new Set(alreadyShown.map(contractKey))
  return profiles.filter((profile) => {
    const key = contractKey(profile)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function dedupeOutputOptions(
  options: LUTOutputOption[],
  alreadyShown: LUTOutputOption[] = [],
) {
  const signalKey = (option: LUTOutputOption) =>
    [option.gamut, option.transfer, option.range].join(':')
  const seen = new Set(alreadyShown.map(signalKey))
  return options.filter((option) => {
    const key = signalKey(option)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function toDeclaredOutputOption(
  profile: LUTColorProfile,
): LUTOutputOption | undefined {
  const selectable = toSelectableContract(profile)
  if (
    !selectable?.outputGamut ||
    !selectable.outputTransfer ||
    !selectable.outputRange
  ) {
    return undefined
  }

  return {
    id: `${profile.id}:declared-output`,
    label: getProfileOutputLabel(selectable),
    gamut: selectable.outputGamut,
    transfer: selectable.outputTransfer,
    range: selectable.outputRange,
    sourceProfile: profile,
  }
}

export function toSearchOutputOption(
  profile: LUTColorProfile,
): LUTOutputOption {
  return {
    id: `${profile.id}:search-output`,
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

export function groupOutputOptions(options: LUTOutputOption[]) {
  return groupByProfile(options, (option) => option.sourceProfile)
}
