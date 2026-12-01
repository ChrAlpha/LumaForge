import type { ReferenceFrameHeader } from '@lumaforge/render-engine/preview'
import { act, render } from '@testing-library/react'
import { memo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ReferenceRender } from '../hooks/useReferenceRender'
import { DEFAULT_COLOR_INTENT, setColorIntent } from '../state/workflow.atoms'
import type { LookStage } from './ReferenceRenderContext'
import {
  ReferenceRenderProvider,
  useLookStage,
  useReferenceRenderState,
  useReferenceScene,
} from './ReferenceRenderContext'

const reference = vi.hoisted(() => ({
  enabled: [] as boolean[],
  current: { status: 'loading' } as ReferenceRender,
}))

vi.mock('../hooks/useReferenceRender', () => ({
  useReferenceRender: (input: { enabled: boolean }) => {
    reference.enabled.push(input.enabled)
    return input.enabled ? reference.current : null
  },
}))

const header = { width: 4, height: 3 } as ReferenceFrameHeader
const frame = () => ({
  requestId: 1,
  sourceId: 'reference',
  rgba: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
})
const ready = (): ReferenceRender => ({
  status: 'ready',
  header,
  neutral: frame(),
  processed: null,
})

afterEach(() => {
  reference.enabled.length = 0
  reference.current = { status: 'loading' }
  setColorIntent(DEFAULT_COLOR_INTENT)
})

function owner(
  photoOpen: boolean,
  photoLoading: boolean,
  children: React.ReactNode = null,
) {
  return (
    <ReferenceRenderProvider photoOpen={photoOpen} photoLoading={photoLoading}>
      {children}
    </ReferenceRenderProvider>
  )
}

describe('the reference render owner', () => {
  it('holds the frame until a RAW opens, through a first load that fails, and starts nothing for a replacement', () => {
    const view = render(owner(false, false))
    const held = () => reference.enabled.at(-1)
    expect(held()).toBe(true)

    // The first RAW loads: the frame stays for a load that fails.
    view.rerender(owner(false, true))
    expect(held()).toBe(true)
    view.rerender(owner(false, false))
    expect(held()).toBe(true)

    // A RAW opens, then another replaces it: no scene between the two.
    view.rerender(owner(false, true))
    view.rerender(owner(true, false))
    expect(held()).toBe(false)
    view.rerender(owner(false, true))
    expect(held()).toBe(false)
    view.rerender(owner(true, false))
    expect(held()).toBe(false)

    // A reset leaves the stage empty: the scene comes back.
    view.rerender(owner(false, false))
    expect(held()).toBe(true)
  })

  it('starts nothing when the page mounts on a RAW still loading', () => {
    render(owner(false, true))
    expect(reference.enabled).not.toContain(true)
  })

  it('says what a look draws on: the scene while it loads or shows, nothing while it cannot load or a RAW loads, the photo once one is open', () => {
    let stage: LookStage | undefined
    let aspect: number | null | undefined
    function Reader({ hasImage }: { hasImage: boolean }) {
      stage = useLookStage(hasImage)
      const scene = useReferenceScene()
      aspect = scene?.status === 'shown' ? scene.aspect : null
      return null
    }
    const view = render(owner(false, false, <Reader hasImage={false} />))
    expect([stage, aspect]).toEqual(['scene', null])

    reference.current = ready()
    view.rerender(owner(false, false, <Reader hasImage={false} />))
    expect([stage, aspect]).toEqual(['scene', 4 / 3])

    // The first RAW loads over the scene: no aspect for the layout.
    view.rerender(owner(false, true, <Reader hasImage={false} />))
    expect([stage, aspect]).toEqual(['no-scene', null])

    view.rerender(owner(true, false, <Reader hasImage />))
    expect(stage).toBe('photo')

    reference.current = { status: 'unavailable' }
    view.rerender(owner(false, false, <Reader hasImage={false} />))
    expect([stage, aspect]).toEqual(['no-scene', null])
  })

  it('renders nothing that reads the scene for a strength step or a new frame', () => {
    reference.current = ready()
    const renders = { scene: 0, frames: 0 }
    const SceneReader = memo(() => {
      useReferenceScene()
      renders.scene += 1
      return null
    })
    const FramesReader = memo(() => {
      useReferenceRenderState()
      renders.frames += 1
      return null
    })
    const children = (
      <>
        <SceneReader />
        <FramesReader />
      </>
    )
    const view = render(owner(false, false, children))
    expect(renders).toEqual({ scene: 1, frames: 1 })

    // A new frame of the same scene, and a strength step.
    reference.current = ready()
    view.rerender(owner(false, false, children))
    act(() => setColorIntent((intent) => ({ ...intent, intensity: 0.42 })))
    expect(renders.scene).toBe(1)
    expect(renders.frames).toBe(2)
  })
})
