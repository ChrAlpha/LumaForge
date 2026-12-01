import { useEffect, useId, useRef, useState } from 'react'

import { useOnlineLutResourceState } from '../../hooks/useOnlineLutResourceState'
import type { UseOnlineLutSourcesResult } from '../../hooks/useOnlineLutSources'

/** What the Looks sheet shows: the user's looks, the applied look's page, or a catalog in full. */
export type MobileLooksSheetView = 'overview' | 'look' | 'catalog'

interface UseMobileLooksSheetControllerInput {
  /** The view the sheet opens on; null while it is closed. */
  openOn: 'overview' | 'look' | null
  /** A look is applied: without one there is no page to show. */
  lookApplied: boolean
  onlineLutSources?: UseOnlineLutSourcesResult
}

export function useMobileLooksSheetController({
  openOn,
  lookApplied,
  onlineLutSources,
}: UseMobileLooksSheetControllerInput) {
  const onlineSourceInputId = useId()
  const [view, setView] = useState<MobileLooksSheetView>(openOn ?? 'overview')
  const [catalogResourceId, setCatalogResourceId] = useState<string | null>(
    null,
  )
  const overviewBodyRef = useRef<HTMLDivElement | null>(null)
  const catalogBodyRef = useRef<HTMLDivElement | null>(null)
  const open = openOn !== null

  const resources = onlineLutSources?.state.resources
  const onlineResourceState = useOnlineLutResourceState({
    state: onlineLutSources?.state,
    resourceId: catalogResourceId,
  })

  // Each opening starts on the view it was opened for.
  const [openedOn, setOpenedOn] = useState(openOn)
  if (openedOn !== openOn) {
    setOpenedOn(openOn)
    setView(openOn ?? 'overview')
    setCatalogResourceId(null)
  }
  // A look cleared under its page leaves the overview, which lists the rest.
  if (view === 'look' && !lookApplied) setView('overview')

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  useEffect(() => {
    if (view !== 'catalog' || !catalogResourceId) return
    const resourceExists =
      resources?.some((resource) => resource.id === catalogResourceId) ?? false

    if (!resourceExists) {
      setCatalogResourceId(null)
      setView('overview')
    }
  }, [catalogResourceId, resources, view])

  const scrollOverviewToTop = () => {
    requestAnimationFrame(() => {
      if (overviewBodyRef.current) overviewBodyRef.current.scrollTop = 0
    })
  }

  const returnToOverview = () => {
    setView('overview')
    setCatalogResourceId(null)
    scrollOverviewToTop()
  }

  const openCatalogResource = (resourceId: string) => {
    setCatalogResourceId(resourceId)
    setView('catalog')
  }

  const openLookPage = () => setView('look')

  return {
    view,
    onlineSourceInputId,
    overviewBodyRef,
    catalogBodyRef,
    ...onlineResourceState,
    returnToOverview,
    openCatalogResource,
    openLookPage,
  }
}
