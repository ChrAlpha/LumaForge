import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import {
  COLOR_GRAPH_INTENT_KEYS,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { testLook } from '~/lib/lut/look.fixture'
import { testLutAsset } from '~/modules/raw-processor/test-support/builders'

import type { ImageSession, StyleAsset } from '../../model/session'
import { createTestSession } from '../../test-support/builders'
import {
  projectEffectiveColorIntent,
  projectSessionLookIntensity,
} from './effective-color-intent'
import { DEFAULT_LOOK_INTENSITY } from './style-system'

const storedIntent: ColorGraphIntent = Object.freeze({
  ...NEUTRAL_USER_COLOR_INTENT,
  userExposureEv: 0.5,

  intensity: 0.42,
})

function createSession(activeStyle: StyleAsset | null): ImageSession {
  return createTestSession({
    id: 'effective-intent-session',
    activeStyle,
    viewState: { compareSplit: 0.3, zoom: 2, panX: 10, panY: 20 },
  })
}

function customLook(currentIntensity: number): StyleAsset {
  return {
    lutAsset: testLutAsset(),
    name: 'Client Look',
    defaultIntensity: DEFAULT_LOOK_INTENSITY,
    currentIntensity,
  }
}

describe('projectSessionLookIntensity', () => {
  it('projects the look strength a session owns, and the default without one', () => {
    expect(projectSessionLookIntensity(createSession(customLook(0.37)))).toBe(
      0.37,
    )
    expect(projectSessionLookIntensity(createSession(null))).toBe(
      DEFAULT_LOOK_INTENSITY,
    )
    expect(DEFAULT_LOOK_INTENSITY).toBe(0.7)
  })
})

describe('projectEffectiveColorIntent', () => {
  it('returns the stored intent itself while no session exists', () => {
    expect(projectEffectiveColorIntent(storedIntent, null)).toBe(storedIntent)
  })

  it('projects a look-less session to no look at the default strength', () => {
    const detachedLook: ColorGraphIntent = {
      ...storedIntent,

      intensity: 1,
    }

    expect(
      projectEffectiveColorIntent(detachedLook, createSession(null)),
    ).toEqual({
      ...storedIntent,

      intensity: 0.7,
    })
  })

  it('reuses the stored intent when a look-less session projects nothing new', () => {
    const neutral: ColorGraphIntent = { ...storedIntent, intensity: 0.7 }

    expect(projectEffectiveColorIntent(neutral, createSession(null))).toBe(
      neutral,
    )
  })

  it('projects a custom session look with its continuous strength', () => {
    const effective = projectEffectiveColorIntent(
      storedIntent,
      createSession(customLook(0.37)),
    )

    expect(effective).toEqual({
      ...storedIntent,

      intensity: 0.37,
    })
    expect(Object.keys(effective).sort()).toEqual(
      [...COLOR_GRAPH_INTENT_KEYS].sort(),
    )
  })

  it('reuses the stored intent when it already carries the session look', () => {
    const carried: ColorGraphIntent = {
      ...storedIntent,

      intensity: 0.37,
    }

    expect(
      projectEffectiveColorIntent(carried, createSession(customLook(0.37))),
    ).toBe(carried)
  })

  it('keeps a zero-strength custom look, so export keeps its LUT and contract checks', () => {
    const effective = projectEffectiveColorIntent(
      storedIntent,
      createSession(customLook(0)),
    )
    const graph = resolveExportColorGraph({ ...effective, look: testLook() })
    if (!graph.supported) throw new Error(graph.message)
    expect(graph.steps).toContainEqual(
      expect.objectContaining({ kind: 'lut-output-to-srgb', intensity: 0 }),
    )
  })

  it('never carries session view state into the projected intent', () => {
    const effective = projectEffectiveColorIntent(
      storedIntent,
      createSession(customLook(0.5)),
    )

    expect(effective).not.toHaveProperty('viewMode')
    expect(effective).not.toHaveProperty('compareSplit')
    expect(effective).not.toHaveProperty('rawRenderExposure')
    expect(effective).not.toHaveProperty('lut')
  })
})
