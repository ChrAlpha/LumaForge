import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { useMemo } from 'react'

import type { LookContractState } from '../services/look/active-look'
import { deriveLUTContractView } from '../services/look/lut-contract'

const NO_SUGGESTIONS: readonly LUTColorProfile[] = []

export function useLutContractSummary(lookContract: LookContractState | null) {
  const contractView = useMemo(
    () => deriveLUTContractView(lookContract),
    [lookContract],
  )

  return {
    profileSuggestions: lookContract?.suggestions ?? NO_SUGGESTIONS,
    resolvedProfile:
      contractView.status === 'confirmed' ||
      contractView.status === 'incomplete-output'
        ? contractView.profile
        : undefined,
    contractView,
  }
}
