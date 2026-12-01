import type { ReactNode } from 'react'
import { createContext, useContext, useState } from 'react'

import { useRawToolIntensity } from '../hooks/useRawToolState'
import type { ReferenceRender } from '../hooks/useReferenceRender'
import { useReferenceRender } from '../hooks/useReferenceRender'
import { useConfirmedLookValue } from '../state/workflow.atoms'

const ReferenceRenderContext = createContext<ReferenceRender | null>(null)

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
  return (
    <ReferenceRenderContext value={render}>{children}</ReferenceRenderContext>
  )
}

/** The reference render, or null while a RAW is open. */
export function useReferenceRenderState(): ReferenceRender | null {
  return useContext(ReferenceRenderContext)
}

/**
 * What a look draws on: the open photo, the reference scene before one, or
 * nothing while the scene cannot load and no photo is open.
 */
export type LookStage = 'photo' | 'scene' | 'no-scene'

export function useLookStage(hasImage: boolean): LookStage {
  const render = useReferenceRenderState()
  if (hasImage) return 'photo'
  return render?.status === 'unavailable' ? 'no-scene' : 'scene'
}
