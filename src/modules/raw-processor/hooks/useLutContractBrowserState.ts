import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { useCallback, useMemo, useState } from 'react'

import type {
  LUTPickerOutput,
  LUTPickerState,
} from '../services/look/lut-picker-model'
import {
  clear,
  deriveLUTPicker,
  pickerApplication,
  selectInput,
  selectOutput,
} from '../services/look/lut-picker-model'

export function useLutContractBrowserState({
  query,
  suggestions,
  currentProfile: applied,
}: {
  query: string
  suggestions: readonly LUTColorProfile[]
  currentProfile?: LUTColorProfile
}) {
  const [draft, setDraft] = useState<LUTPickerState['draft']>({})
  const state = useMemo(() => ({ applied, draft }), [applied, draft])
  const model = useMemo(
    () => deriveLUTPicker(state, suggestions, query),
    [state, suggestions, query],
  )

  const reset = useCallback(
    (input?: LUTColorProfile | null) => {
      setDraft((previous) => {
        const start = clear({ applied, draft: previous })
        return input ? selectInput(start, input).draft : start.draft
      })
    },
    [applied],
  )

  return {
    ...model,
    reset,
    selectInput(input: LUTColorProfile) {
      setDraft(selectInput(state, input).draft)
    },
    selectOutput(output: LUTPickerOutput) {
      const next = selectOutput(state, output)
      setDraft(next.draft)
      return pickerApplication(next)
    },
  }
}
