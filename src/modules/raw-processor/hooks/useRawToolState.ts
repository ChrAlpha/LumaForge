import type {
  ColorGraphIntent,
  NormalizedSelectiveColorBands,
} from '@lumaforge/luma-color-runtime'
import { atom, useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { useMemo } from 'react'

import { jotaiStore } from '~/lib/jotai'

import type { ColorValue } from '../components/color-fields'
import type { ToneValue } from '../components/tone-fields'
import type { ProcessingStatus } from '../model/workflow'
import { useHdrExportValue } from '../state/export-options.atoms'
import {
  processingParamsAtom,
  useProcessingStatusValue,
  useProgressValue,
} from '../state/workflow.atoms'

/** The workflow stage a tool surface shows. */
export interface RawToolStatus {
  status: ProcessingStatus
  isExporting: boolean
}

/** The adjustment values a tool surface edits, as the photo renders them. */
export interface RawToolAdjustments {
  /** How much of the look reaches the photo, 0..1. */
  activeIntensity: number
  tone: ToneValue
  color: ColorValue
  selectiveColor: NormalizedSelectiveColorBands
}

const storeOptions = { store: jotaiStore }

// Read-only projections of the color intent. They hold no value of their
// own, and a reader rerenders only when the part it reads changes.

function pickTone(intent: ColorGraphIntent): ToneValue {
  return {
    userExposureEv: intent.userExposureEv,
    userContrast: intent.userContrast,
    userHighlights: intent.userHighlights,
    userShadows: intent.userShadows,
    userWhites: intent.userWhites,
    userBlacks: intent.userBlacks,
  }
}

function pickColor(intent: ColorGraphIntent): ColorValue {
  return {
    userTemperature: intent.userTemperature,
    userTint: intent.userTint,
    userSaturation: intent.userSaturation,
    userVibrance: intent.userVibrance,
  }
}

function sameFields<Value extends object>(left: Value, right: Value) {
  return (Object.keys(left) as (keyof Value)[]).every((key) =>
    Object.is(left[key], right[key]),
  )
}

const toneAtom = selectAtom(processingParamsAtom, pickTone, sameFields)
const colorAtom = selectAtom(processingParamsAtom, pickColor, sameFields)
// The HSL record is copied by reference through every intent write, so a
// tone or colour edit leaves it the same record.
const selectiveColorAtom = selectAtom(
  processingParamsAtom,
  (intent): NormalizedSelectiveColorBands => intent.selectiveColor,
)
// The strength the active look applies at; the default while there is none.
const activeIntensityAtom = selectAtom(
  processingParamsAtom,
  (intent) => intent.intensity,
)

/** The workflow stage, without its progress. */
export function useRawToolStatus(): RawToolStatus {
  const status = useProcessingStatusValue()
  return useMemo(
    () => ({ status, isExporting: status === 'exporting' }),
    [status],
  )
}

/** Workflow progress, 0-100. Only a reader of it rerenders as it moves. */
export function useRawToolProgress(): number {
  return useProgressValue()
}

/**
 * The adjustments the photo renders with. Each part keeps its identity
 * while its values are unchanged, so an intent write that moves no
 * adjustment changes nothing here.
 */
export function useRawToolAdjustments(): RawToolAdjustments {
  const activeIntensity = useAtomValue(activeIntensityAtom, storeOptions)
  const tone = useAtomValue(toneAtom, storeOptions)
  const color = useAtomValue(colorAtom, storeOptions)
  const selectiveColor = useAtomValue(selectiveColorAtom, storeOptions)
  return useMemo(
    () => ({ activeIntensity, tone, color, selectiveColor }),
    [activeIntensity, color, selectiveColor, tone],
  )
}

/** Whether the full-resolution export also writes the HDR gain map. */
export function useRawToolHdrExport(): boolean {
  return useHdrExportValue()
}

/** How much of the look reaches the photo, 0..1, alone: a tone or colour edit leaves its reader alone. */
export function useRawToolIntensity(): number {
  return useAtomValue(activeIntensityAtom, storeOptions)
}

const adjustmentsAtom = atom((get): RawToolAdjustments => ({
  activeIntensity: get(activeIntensityAtom),
  tone: get(toneAtom),
  color: get(colorAtom),
  selectiveColor: get(selectiveColorAtom),
}))

/**
 * One value read from the adjustments, for a reader that shows a summary of
 * them: it rerenders when the value changes, not on every scrub step that
 * leaves it the same. `select` keeps its identity across renders.
 */
export function useRawToolAdjustmentsSummary<Value>(
  select: (adjustments: RawToolAdjustments) => Value,
): Value {
  const summaryAtom = useMemo(
    () => atom((get) => select(get(adjustmentsAtom))),
    [select],
  )
  return useAtomValue(summaryAtom, storeOptions)
}
