import type {
  LUTColorProfile,
  LUTContractResolution,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'

import type { LookContractState } from './active-look'

/** A registry profile as the contract it names, its output fields as given. */
function contractOf(profile: LUTColorProfile): StoredLUTContractSelection {
  return {
    role: profile.role,
    inputProfile: profile.id,
    inputGamut: profile.inputGamut,
    inputTransfer: profile.inputTransfer,
    inputRange: profile.inputRange,
    ...(profile.outputGamut && { outputGamut: profile.outputGamut }),
    ...(profile.outputTransfer && { outputTransfer: profile.outputTransfer }),
    ...(profile.outputRange && { outputRange: profile.outputRange }),
  }
}

function suggestionsOf(declared: LUTContractResolution) {
  return declared.kind === 'recommended' ||
    declared.kind === 'unsupported-output'
    ? declared.recommendations
    : []
}

/** A look whose contract is in force; the source suggests `declared`'s profiles. */
export function confirmedLookContract(
  profile: LUTColorProfile,
  {
    sourceKey = 'a'.repeat(64),
    declared = { kind: 'unknown' },
    fixed = false,
  }: {
    sourceKey?: string
    declared?: LUTContractResolution
    fixed?: boolean
  } = {},
): LookContractState {
  return {
    sourceKey,
    contract: contractOf(profile),
    declared,
    suggestions: suggestionsOf(declared),
    fixed,
  }
}

/** A look waiting for a contract: its source declares `declared`. */
export function pendingLookContract(
  declared: LUTContractResolution,
  sourceKey = 'a'.repeat(64),
): LookContractState {
  return {
    sourceKey,
    contract: null,
    declared,
    suggestions: suggestionsOf(declared),
    fixed: false,
  }
}
