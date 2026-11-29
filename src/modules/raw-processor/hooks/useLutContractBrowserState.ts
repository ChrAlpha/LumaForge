import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { TIER1_LUT_COLOR_PROFILES } from '@lumaforge/luma-color-runtime'
import { useMemo } from 'react'

import type { LUTOutputOption } from '../services/look/lut-output-options'
import {
  buildLUTPickerOptions,
  isExportableOutputOption,
  toProfileOutputOption,
  toSearchOutputOption,
} from '../services/look/lut-output-options'

type UseLutContractBrowserStateInput = {
  query: string
  suggestions: LUTColorProfile[]
  draftInputProfile?: LUTColorProfile | null
  currentProfile?: LUTColorProfile | null
}

export function useLutContractBrowserState({
  query,
  suggestions,
  currentProfile,
  draftInputProfile,
}: UseLutContractBrowserStateInput) {
  return useMemo(() => {
    const currentOutput =
      currentProfile && toProfileOutputOption(currentProfile)
    const input = draftInputProfile ?? currentProfile
    const suggestedOutputs = suggestions.map(
      (profile) =>
        toProfileOutputOption(profile) ?? toSearchOutputOption(profile),
    )
    const canApply = (option: LUTOutputOption) =>
      isExportableOutputOption(option, input)
    return {
      inputs: buildLUTPickerOptions(suggestions, TIER1_LUT_COLOR_PROFILES, {
        applied: currentProfile,
        selected: input,
        query,
      }),
      outputs: buildLUTPickerOptions(
        suggestedOutputs.filter(canApply),
        TIER1_LUT_COLOR_PROFILES.map(toSearchOutputOption).filter(canApply),
        {
          applied:
            currentOutput && canApply(currentOutput)
              ? currentOutput
              : undefined,
          query,
        },
      ),
    }
  }, [currentProfile, draftInputProfile, query, suggestions])
}
