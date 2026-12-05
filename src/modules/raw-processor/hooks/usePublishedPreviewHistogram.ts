import { useAtomValue, useSetAtom } from 'jotai'
import { useLayoutEffect } from 'react'

import { jotaiStore } from '~/lib/jotai'

import { isSameHistogramState } from '../services/preview/histogram-state'
import {
  NO_IMAGE_HISTOGRAM,
  previewHistogramEnabledAtom,
  previewHistogramStateAtom,
} from '../state/histogram.atoms'
import { useProcessingParamsValue } from '../state/workflow.atoms'
import { usePreviewHistogram } from './usePreviewHistogram'
import type { UseRawWorkflowReturn } from './useRawWorkflow.types'

export type PreviewHistogramSource = Pick<
  UseRawWorkflowReturn,
  'decodedImageRef' | 'decodedFrame' | 'lutData' | 'displaySource'
>

/**
 * Runs the preview histogram over the workflow's decoded frame, the stored
 * color intent and the look while a surface shows it, and publishes each
 * result to `previewHistogramStateAtom`. Its runs and results stay out of
 * the workflow's own renders, so a result rerenders only what reads the
 * atom, and a scrub step renders the runner, not the workspace.
 */
export function usePublishedPreviewHistogram(source: PreviewHistogramSource) {
  const enabled = useAtomValue(previewHistogramEnabledAtom)
  const params = useProcessingParamsValue()
  const histogram = usePreviewHistogram({
    enabled,
    imageRef: source.decodedImageRef,
    frame: source.decodedFrame,
    params,
    lutData: source.lutData,
    displaySource: source.displaySource,
  })
  const publish = useSetAtom(previewHistogramStateAtom, { store: jotaiStore })

  // Before paint, so a surface never draws bins the runner has moved past.
  useLayoutEffect(() => {
    publish((current) =>
      isSameHistogramState(current, histogram) ? current : histogram,
    )
  }, [histogram, publish])
  useLayoutEffect(() => () => publish(NO_IMAGE_HISTOGRAM), [publish])
}
