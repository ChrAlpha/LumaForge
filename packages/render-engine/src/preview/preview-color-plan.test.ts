import {
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { tableLook } from '../manifest/look.fixture'
import { resolvePreviewColorPlan } from './preview-color-plan'

const look = tableLook()
const exposure = {
  ev: 0.6,
  multiplier: 2 ** 0.6,
  source: 'image-statistics',
} as const
const edited = {
  ...NEUTRAL_USER_COLOR_INTENT,
  userExposureEv: 0.8,
  userTemperature: 15,
  userContrast: 24,
}

describe.each([0, 0.37, 1])('preview at strength %s', (intensity) => {
  const intent = { ...edited, intensity }
  it.each([null, look])(
    'runs the export graph with the accepted look and the edited scene',
    (selected) => {
      const plan = resolvePreviewColorPlan({
        intent,
        look: selected,
        rawRenderExposure: exposure,
      })
      expect(plan.look).toBe(selected)
      expect(plan.effectiveIntent.intensity).toBe(selected ? intensity : 0)
      expect(plan.graph).toEqual(
        resolveExportColorGraph({
          ...intent,
          look: selected,
          rawRenderExposure: exposure,
        }),
      )
    },
  )

  it('draws the technical original with the pinned exposure', () => {
    const plan = resolvePreviewColorPlan({
      intent,
      look,
      rawRenderExposure: exposure,
      variant: 'neutral',
    })
    expect(plan.look).toBeNull()
    expect(plan.graph).toEqual(
      resolveExportColorGraph({
        ...NEUTRAL_USER_COLOR_INTENT,
        intensity: 0,
        look: null,
        rawRenderExposure: exposure,
      }),
    )
  })
})
