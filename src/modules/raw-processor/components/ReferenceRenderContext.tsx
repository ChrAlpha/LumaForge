import type { ReactNode } from 'react'
import { createContext, useContext, useMemo, useState } from 'react'

import { useRawToolIntensity } from '../hooks/useRawToolState'
import type { ReferenceRender } from '../hooks/useReferenceRender'
import { useReferenceRender } from '../hooks/useReferenceRender'
import { useConfirmedLookValue } from '../state/workflow.atoms'

/**
 * What the surfaces read of the reference scene. It changes with the
 * scene's state alone, never with a strength step or a new frame, so the
 * surfaces around the stage do not render with them.
 */
export type ReferenceScene =
  /** On its way: the frame loads, or draws for the first time. */
  | { readonly status: 'loading' }
  /** On the stage, with the frame's width / height. */
  | { readonly status: 'shown'; readonly aspect: number }
  /** Off the stage: the frame could not load, or a RAW loads over it. */
  | { readonly status: 'absent' }

const ReferenceRenderContext = createContext<ReferenceRender | null>(null)
export const ReferenceSceneContext = createContext<ReferenceScene | null>(null)

/**
 * The reference render's one owner: while no RAW is open it draws the
 * active look on the bundled reference frame, once, for the stage, the
 * phone's layout and the look pages alike. With a photo it holds nothing.
 *
 * A RAW loading neither starts nor ends it. The first RAW's load keeps the
 * frame, so a load that fails shows the scene again without fetching it;
 * a replacement loads with no photo on screen and starts nothing.
 */
export function ReferenceRenderProvider({
  photoOpen,
  photoLoading,
  children,
}: {
  /** A RAW is open on the stage. */
  photoOpen: boolean
  /** A RAW is loading and no photo is on the stage yet. */
  photoLoading: boolean
  children: ReactNode
}) {
  const [enabled, setEnabled] = useState(!photoOpen && !photoLoading)
  const nextEnabled = photoOpen ? false : photoLoading ? enabled : true
  if (nextEnabled !== enabled) setEnabled(nextEnabled)
  const look = useConfirmedLookValue()
  const intensity = useRawToolIntensity()
  const render = useReferenceRender({
    look,
    intensity,
    enabled: nextEnabled,
  })
  const status = render?.status ?? null
  const aspect =
    render?.status === 'ready'
      ? render.header.width / render.header.height
      : null
  const scene = useMemo((): ReferenceScene | null => {
    if (status === null) return null
    if (status === 'unavailable' || photoLoading) return { status: 'absent' }
    return aspect === null ? { status: 'loading' } : { status: 'shown', aspect }
  }, [aspect, photoLoading, status])
  return (
    <ReferenceSceneContext value={scene}>
      <ReferenceRenderContext value={render}>{children}</ReferenceRenderContext>
    </ReferenceSceneContext>
  )
}

/** The reference render's frames, for the stage that draws them; null while a RAW is open. */
export function useReferenceRenderState(): ReferenceRender | null {
  return useContext(ReferenceRenderContext)
}

/** The reference scene's state; null while the owner holds no frame. */
export function useReferenceScene(): ReferenceScene | null {
  return useContext(ReferenceSceneContext)
}

/**
 * What a look draws on: the open photo, the reference scene before one, or
 * nothing while the scene cannot load or a RAW loads with no photo open.
 */
export type LookStage = 'photo' | 'scene' | 'no-scene'

export function useLookStage(hasImage: boolean): LookStage {
  const scene = useReferenceScene()
  if (hasImage) return 'photo'
  return scene && scene.status !== 'absent' ? 'scene' : 'no-scene'
}
