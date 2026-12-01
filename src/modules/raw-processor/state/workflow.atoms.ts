import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import {
  NEUTRAL_USER_COLOR_INTENT,
  pickColorGraphIntent,
} from '@lumaforge/luma-color-runtime'
import type { SetStateAction } from 'jotai'
import { atom, useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'

import { createAtomHooks, jotaiStore } from '~/lib/jotai'
import type { PipelineStats } from '~/lib/webgpu/raw-processing-pipeline'

import type { ActiveLook } from '../model/active-look'
import type { ProcessingStatus } from '../model/workflow'
import { confirmedLookOf } from '../services/look/active-look'
import { DEFAULT_LOOK_INTENSITY } from '../services/look/look-strength'
import type { PipelineFacts } from '../services/preview/pipeline-stats'
import {
  areSamePipelineFacts,
  toPipelineFacts,
} from '../services/preview/pipeline-stats'
import { getCurrentView } from './preview-view.atoms'
import { getCurrentSession, setCurrentSession } from './session.atoms'

/**
 * The color intent the photo renders and exports with: the user's color and
 * the strength of the active look, the default while there is none. It holds
 * no view state; the session, or the reference render's detached view before
 * one exists, owns view mode and compare split.
 */
export const DEFAULT_COLOR_INTENT: ColorGraphIntent = Object.freeze({
  ...NEUTRAL_USER_COLOR_INTENT,
  intensity: DEFAULT_LOOK_INTENSITY,
})

const baseProcessingParamsAtom = atom<ColorGraphIntent>({
  ...DEFAULT_COLOR_INTENT,
})

export const [
  processingParamsAtom,
  ,
  useProcessingParamsValue,
  ,
  getProcessingParams,
  setProcessingParams,
] = createAtomHooks(baseProcessingParamsAtom)

export type SetColorIntent = (value: SetStateAction<ColorGraphIntent>) => void

/**
 * The only write into the stored intent. It keeps the intent strict: whatever
 * a caller hands it is copied down to the color fields, so view state can
 * never land there. An updater that returns its input leaves the stored
 * intent untouched.
 */
export const setColorIntent: SetColorIntent = (value) => {
  jotaiStore.set(processingParamsAtom, (prev) => {
    const next = typeof value === 'function' ? value(prev) : value
    return next === prev ? prev : pickColorGraphIntent(next)
  })
}

const baseActiveLookAtom = atom<ActiveLook | null>(null)

export const [
  activeLookAtom,
  ,
  useActiveLookValue,
  ,
  getActiveLook,
  setActiveLook,
] = createAtomHooks(baseActiveLookAtom)

/**
 * The look the photo draws: the active look's owned copy while its contract
 * resolves. Its identity holds until the look or its contract changes.
 */
export const confirmedLookAtom = atom((get) =>
  confirmedLookOf(get(activeLookAtom)),
)

/** The confirmed look read from the store when called. */
export function getConfirmedLook() {
  return jotaiStore.get(confirmedLookAtom)
}

export function useConfirmedLookValue() {
  return useAtomValue(confirmedLookAtom, { store: jotaiStore })
}

const baseProcessingStatusAtom = atom<ProcessingStatus>('idle')

export const [, , useProcessingStatusValue, , , setProcessingStatus] =
  createAtomHooks(baseProcessingStatusAtom)

const baseErrorMessageAtom = atom<string | null>(null)

export const [, , useErrorMessageValue, , , setErrorMessage] =
  createAtomHooks(baseErrorMessageAtom)

const baseProgressAtom = atom<number>(0)

export const [, , useProgressValue, , , setProgress] =
  createAtomHooks(baseProgressAtom)

const basePipelineStatsAtom = atom<PipelineStats | null>(null)

export const [
  ,
  ,
  usePipelineStatsValue,
  useSetPipelineStats,
  getPipelineStats,
  setPipelineStats,
] = createAtomHooks(basePipelineStatsAtom)

// The pipeline facts alone keep their identity while only a frame's timing
// moves, so a reader of them renders when the pipeline changes, not a few
// times a second while an edit renders.
const pipelineFactsAtom = selectAtom(
  basePipelineStatsAtom,
  (stats): PipelineFacts | null => (stats ? toPipelineFacts(stats) : null),
  areSamePipelineFacts,
)

export function usePipelineFactsValue(): PipelineFacts | null {
  return useAtomValue(pipelineFactsAtom, { store: jotaiStore })
}

/**
 * The workflow's store accessors, all on the production store: a read sees a
 * write made in the same tick, before any rerender. Commands and the
 * services they drive take these instead of values from the last render.
 */
export const rawWorkflowStore = {
  getSession: getCurrentSession,
  setSession: setCurrentSession,
  getColorIntent: getProcessingParams,
  setColorIntent,
  getActiveLook,
  setActiveLook,
  getView: getCurrentView,
  setStatus: setProcessingStatus,
  setError: setErrorMessage,
  setProgress,
  setStats: setPipelineStats,
}
