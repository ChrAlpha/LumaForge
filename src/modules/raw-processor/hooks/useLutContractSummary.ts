import type {
  LUTColorProfile,
  LUTContractResolution,
} from '@lumaforge/luma-color-runtime'
import { useMemo } from 'react'

import type { LUTContractSelectionState } from '../model/session'
import { deriveLUTContractView } from '../services/look/lut-contract'

const NO_RECOMMENDATIONS: LUTColorProfile[] = []

type UseLutContractSummaryInput = {
  lutProfileSelection?: LUTContractSelectionState | null
  lutProfileResolution?: LUTContractResolution | null
}

export function useLutContractSummary({
  lutProfileSelection,
  lutProfileResolution,
}: UseLutContractSummaryInput) {
  const contractView = useMemo(
    () => deriveLUTContractView(lutProfileSelection, lutProfileResolution),
    [lutProfileSelection, lutProfileResolution],
  )
  const needsUserSelection =
    lutProfileResolution != null && lutProfileResolution.kind !== 'confirmed'

  return {
    profileSuggestions:
      lutProfileSelection?.recommendations ?? NO_RECOMMENDATIONS,
    resolvedProfile:
      contractView.status === 'confirmed' ||
      contractView.status === 'incomplete-output'
        ? contractView.profile
        : undefined,
    contractView,
    needsUserSelection,
  }
}
