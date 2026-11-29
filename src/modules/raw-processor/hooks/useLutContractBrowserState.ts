import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { searchLUTColorProfiles } from '@lumaforge/luma-color-runtime'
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
  const registry = useMemo(() => searchLUTColorProfiles(query), [query])
  const recommendations = useMemo(
    () => searchLUTColorProfiles(query, suggestions),
    [query, suggestions],
  )

  return useMemo(() => {
    const currentOutput =
      currentProfile && toProfileOutputOption(currentProfile)
    const suggestedOutputs = recommendations.map(
      (profile) =>
        toProfileOutputOption(profile) ?? toSearchOutputOption(profile),
    )
    if (currentOutput) suggestedOutputs.unshift(currentOutput)
    const canApply = (option: LUTOutputOption) =>
      isExportableOutputOption(option, draftInputProfile)
    return {
      inputs: buildLUTPickerOptions(
        recommendations,
        registry,
        draftInputProfile,
      ),
      outputs: buildLUTPickerOptions(
        suggestedOutputs.filter(canApply),
        registry.map(toSearchOutputOption).filter(canApply),
        currentOutput,
      ),
    }
  }, [currentProfile, draftInputProfile, recommendations, registry])
}
