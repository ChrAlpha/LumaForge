import type {
  LUTColorProfile,
  LUTContractResolution,
} from '@lumaforge/luma-color-runtime'
import { useState } from 'react'

import { useLutContractBrowserState } from '../../hooks/useLutContractBrowserState'
import { useLutContractSummary } from '../../hooks/useLutContractSummary'
import type { LUTContractSelectionState } from '../../model/session'
import type { LUTContractView } from '../../services/look/lut-contract'
import { toSelectableContract } from '../../services/look/lut-contract'
import type { LUTOutputOption } from '../../services/look/lut-output-options'
import { composeLUTOutputOption } from '../../services/look/lut-output-options'
import type { LookContractStep } from './MobileLookFooter'

/**
 * Where a contract edit starts: at the output when only the output is
 * missing, otherwise at the input.
 */
export function initialContractStep(
  status: LUTContractView['status'],
): LookContractStep {
  return status === 'incomplete-output' ? 'output' : 'input'
}

/**
 * Two-step LUT contract editing (input, then output) for the mobile Look
 * deck: the step, the search query, and the input drafted before an output
 * completes the contract.
 */
export function useMobileLutContractEditor({
  lutProfileSelection,
  lutProfileResolution,
  onLutProfileSelect,
  onComplete,
}: {
  lutProfileSelection?: LUTContractSelectionState | null
  lutProfileResolution?: LUTContractResolution | null
  onLutProfileSelect: (profile: LUTColorProfile) => void
  /** The contract is complete; the editor's job is done. */
  onComplete: () => void
}) {
  const [contractQuery, setContractQuery] = useState('')
  const summary = useLutContractSummary({
    lutProfileSelection,
    lutProfileResolution,
  })
  const [draftInputProfile, setDraftInputProfile] =
    useState<LUTColorProfile | null>(summary.resolvedProfile ?? null)
  const { inputs, outputs } = useLutContractBrowserState({
    query: contractQuery,
    suggestions: summary.profileSuggestions,
    currentProfile: summary.resolvedProfile,
    draftInputProfile,
  })
  const [contractStep, setContractStep] = useState<LookContractStep>(() =>
    initialContractStep(summary.contractView.status),
  )

  const start = (
    step: LookContractStep = initialContractStep(summary.contractView.status),
    draftOverride?: LUTColorProfile | null,
  ) => {
    setDraftInputProfile(
      draftOverride !== undefined
        ? draftOverride
        : (summary.resolvedProfile ?? null),
    )
    setContractQuery('')
    setContractStep(step)
  }

  const selectInput = (profile: LUTColorProfile) => {
    setDraftInputProfile(profile)
    setContractQuery('')
    setContractStep('output')
  }

  const selectOutput = (option: LUTOutputOption) => {
    onLutProfileSelect(composeLUTOutputOption(option, draftInputProfile))
    setContractQuery('')
    onComplete()
  }

  /**
   * A recommendation that declares its output completes the contract in one
   * tap; one that names only its input drafts it and moves on to the output.
   */
  const applyRecommendation = (profile: LUTColorProfile) => {
    if (toSelectableContract(profile)) {
      onLutProfileSelect(profile)
      setContractQuery('')
      onComplete()
      return
    }
    selectInput(profile)
  }

  const back = () => {
    setContractQuery('')
    setContractStep('input')
  }

  return {
    ...summary,
    inputs,
    outputs,
    contractStep,
    contractQuery,
    draftInputProfile,
    setContractQuery,
    start,
    back,
    selectInput,
    selectOutput,
    applyRecommendation,
  }
}
