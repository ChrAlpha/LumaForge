import type {
  LUTColorProfile,
  LUTContractResolution,
} from '@lumaforge/luma-color-runtime'
import { useState } from 'react'

import { useLutContractBrowserState } from '../../hooks/useLutContractBrowserState'
import { useLutContractSummary } from '../../hooks/useLutContractSummary'
import type { LUTContractSelectionState } from '../../model/session'
import type { LUTContractView } from '../../services/look/lut-contract'
import type { LUTPickerOutput } from '../../services/look/lut-picker-model'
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
  onClose,
}: {
  lutProfileSelection?: LUTContractSelectionState | null
  lutProfileResolution?: LUTContractResolution | null
  onLutProfileSelect: (profile: LUTColorProfile) => void
  /** Return to the Look strip after applying or leaving the draft. */
  onClose: () => void
}) {
  const [contractQuery, setContractQuery] = useState('')
  const summary = useLutContractSummary({
    lutProfileSelection,
    lutProfileResolution,
  })
  const picker = useLutContractBrowserState({
    query: contractQuery,
    suggestions: summary.profileSuggestions,
    currentProfile: summary.resolvedProfile,
  })
  const [contractStep, setContractStep] = useState<LookContractStep>(() =>
    initialContractStep(summary.contractView.status),
  )

  const start = (
    step: LookContractStep = initialContractStep(summary.contractView.status),
    draftOverride?: LUTColorProfile | null,
  ) => {
    picker.reset(draftOverride)
    setContractQuery('')
    setContractStep(step)
  }

  const selectInput = (profile: LUTColorProfile) => {
    picker.selectInput(profile)
    setContractQuery('')
    setContractStep('output')
  }

  const close = () => {
    picker.reset()
    setContractQuery('')
    onClose()
  }

  const apply = (profile: LUTColorProfile) => {
    onLutProfileSelect(profile)
    close()
  }

  const selectOutput = (option: LUTPickerOutput) => {
    const { contract } = picker.selectOutput(option)
    if (contract) apply(contract)
  }

  const back = () => {
    setContractQuery('')
    setContractStep('input')
  }

  return {
    ...summary,
    inputs: picker.inputs,
    outputs: picker.outputs,
    contractStep,
    contractQuery,
    draftInputProfile: picker.input,
    setContractQuery,
    start,
    back,
    selectInput,
    selectOutput,
    apply,
    close,
  }
}
