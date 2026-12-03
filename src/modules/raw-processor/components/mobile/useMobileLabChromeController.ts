import { useAtom } from 'jotai'
import { useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { IMMERSIVE_STAGGER_MS } from '../../motion'
import { mobileHistogramShownAtom } from '../../state/histogram.atoms'
import type { ScrubFieldId } from './AdjustListPanel'
import type { MobileLookView, MobileMode } from './mobile-stage-layout'
import type { LookImportArm } from './MobileLookDeck'
import { useMobilePreviewGestures } from './useMobilePreviewGestures'

export type MobileLabViewMode = 'processed' | 'original' | 'compare'

/**
 * What the compare lens does. `split` opens the RAW / final split; the CPU
 * preview has no split surface, so there the lens is an `original` toggle
 * between the unprocessed and the processed photo.
 */
export type MobileCompareLensMode = 'split' | 'original'

interface UseMobileLabChromeControllerInput {
  hasImage: boolean
  isProcessing: boolean
  previewSuspended?: boolean
  compareDisabled?: boolean
  compareMode?: MobileCompareLensMode
  preferExportMode?: boolean
  previewFrameEl?: HTMLDivElement | null
  viewMode: MobileLabViewMode
  onViewModeChange: (mode: MobileLabViewMode) => void
  /**
   * Identifies the applied look (null without one). A change means a look
   * was applied or cleared, which drops a pinned original.
   */
  appliedLookKey?: string | null
}

export function useMobileLabChromeController({
  hasImage,
  isProcessing,
  previewSuspended,
  compareDisabled,
  compareMode = 'split',
  preferExportMode,
  previewFrameEl,
  viewMode,
  onViewModeChange,
  appliedLookKey = null,
}: UseMobileLabChromeControllerInput) {
  const prefersReduced = useReducedMotion() ?? false
  const [mode, setMode] = useState<MobileMode>('look')
  const [scrubField, setScrubField] = useState<ScrubFieldId | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  // The Looks sheet and the view it opens on; null while it is closed.
  const [looksSheet, setLooksSheet] = useState<'overview' | 'look' | null>(null)
  // The Look deck shows its strip or the look contract chosen inline.
  const [lookView, setLookView] = useState<MobileLookView>('strip')
  // The import the deck waits on outlives the deck, which unmounts while a
  // photo's pipeline is busy.
  const lookImport = useRef<LookImportArm | null>(null)
  const [peeking, setPeeking] = useState(false)
  const [immersive, setImmersive] = useState(false)
  // The atom is the state: the histogram runs only while a surface draws
  // it, and on a phone that is while it is turned on.
  const [histogramOpen, setHistogramOpen] = useAtom(mobileHistogramShownAtom)
  useEffect(() => () => setHistogramOpen(false), [setHistogramOpen])
  const [dockExpanded, setDockExpanded] = useState(true)
  const [compareSplitOpen, setCompareSplitOpen] = useState(false)
  // The original toggle (CPU preview): the view a peek hands back to.
  const [originalShown, setOriginalShown] = useState(false)
  const originalShownRef = useRef(false)
  // Export is a terminal action, not a tool: it borrows the deck slot while
  // open and hands it back to the tool that was there (`mode` is untouched).
  const [exportOpen, setExportOpen] = useState(false)
  const viewModeBeforePeek = useRef<MobileLabViewMode>('processed')
  const compareSplitOpenRef = useRef(false)
  const suppressNextPeekRestore = useRef(false)
  // Set while the compare lens is held: the lens owns this peek, and it ends
  // it on release no matter what the split is doing underneath.
  const lensPeekActive = useRef(false)
  const preferExportModeWasActive = useRef(false)
  const immersiveStaggerTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  )
  const expandedBeforeImmersive = useRef(false)
  // What a peek restores when it ends: the split, the pinned original, or
  // the processed photo.
  const restingViewMode = (): MobileLabViewMode =>
    compareSplitOpenRef.current
      ? 'compare'
      : originalShownRef.current
        ? 'original'
        : 'processed'
  const previewReleasedReady =
    hasImage && previewSuspended === true && !isProcessing
  const handoffActive = hasImage && (isProcessing || previewReleasedReady)
  const focusActive = scrubField !== null
  // While export holds the preview released, an edit would discard the
  // delivered JPEG. Until Restore nothing hands the deck back to a tool or
  // opens the contract, the Looks sheet or a scrub. The lock is read when an
  // entry point is called, so a panel still leaving the screen cannot
  // re-enter through the callbacks it holds from an earlier render.
  const editsLocked = hasImage && previewSuspended === true
  const editsLockedRef = useRef(editsLocked)
  editsLockedRef.current = editsLocked

  // The view mode this controller last asked the stage for. A view mode
  // that lands without being asked for came from elsewhere (Transform's
  // Lines and Grid ask for the processed photo, the CPU fallback drops the
  // split), and the lens state follows the stage instead of claiming a
  // split or an original that is no longer on screen.
  const requestedViewMode = useRef<MobileLabViewMode>(viewMode)
  const requestViewMode = useCallback(
    (mode: MobileLabViewMode) => {
      requestedViewMode.current = mode
      onViewModeChange(mode)
    },
    [onViewModeChange],
  )

  useEffect(() => {
    if (viewMode === requestedViewMode.current) return
    requestedViewMode.current = viewMode
    if (viewMode !== 'compare' && compareSplitOpenRef.current) {
      compareSplitOpenRef.current = false
      suppressNextPeekRestore.current = false
      setCompareSplitOpen(false)
    }
    if (viewMode !== 'original' && originalShownRef.current) {
      originalShownRef.current = false
      setOriginalShown(false)
    }
  }, [viewMode])

  // A pinned original (the CPU preview's lens) shows the unprocessed photo,
  // so it would hide every edit made under it. An edit drops it: a scrub
  // starting, a tool change, a look applied or cleared. A lens still held
  // restores the processed photo on release.
  const dropOriginalPin = useCallback(() => {
    if (!originalShownRef.current) return
    originalShownRef.current = false
    setOriginalShown(false)
    if (!lensPeekActive.current) requestViewMode('processed')
  }, [requestViewMode])

  const previousLookKey = useRef(appliedLookKey)
  useEffect(() => {
    if (previousLookKey.current === appliedLookKey) return
    previousLookKey.current = appliedLookKey
    dropOriginalPin()
  }, [appliedLookKey, dropOriginalPin])

  const startScrub = (field: ScrubFieldId | null) => {
    if (field !== null) {
      if (editsLockedRef.current) return
      dropOriginalPin()
    }
    setScrubField(field)
  }

  // A new compare mode (the GPU preview falling back to the CPU one) has a
  // different lens: nothing the old one held carries over.
  const previousCompareMode = useRef(compareMode)
  useEffect(() => {
    if (previousCompareMode.current === compareMode) return
    previousCompareMode.current = compareMode
    compareSplitOpenRef.current = false
    suppressNextPeekRestore.current = false
    lensPeekActive.current = false
    originalShownRef.current = false
    setCompareSplitOpen(false)
    setOriginalShown(false)
    setPeeking(false)
    if (viewMode !== 'processed') requestViewMode('processed')
  }, [compareMode, requestViewMode, viewMode])

  useEffect(() => {
    if (!compareDisabled) return
    compareSplitOpenRef.current = false
    suppressNextPeekRestore.current = false
    lensPeekActive.current = false
    originalShownRef.current = false
    setOriginalShown(false)
    setCompareSplitOpen(false)
    setPeeking(false)
    if (viewMode !== 'processed') requestViewMode('processed')
  }, [compareDisabled, requestViewMode, viewMode])

  // Closes everything transient over the photo: a scrub, immersive mode,
  // the Looks sheet, More, the compare split and the histogram.
  const resetTransientChrome = useCallback(() => {
    if (immersiveStaggerTimer.current !== null) {
      clearTimeout(immersiveStaggerTimer.current)
      immersiveStaggerTimer.current = null
    }
    expandedBeforeImmersive.current = false
    setScrubField(null)
    setImmersive(false)
    setLooksSheet(null)
    setMoreOpen(false)
    compareSplitOpenRef.current = false
    suppressNextPeekRestore.current = false
    setCompareSplitOpen(false)
    setHistogramOpen(false)
  }, [setHistogramOpen])

  useEffect(() => {
    if (hasImage) return
    resetTransientChrome()
    setLookView('strip')
    setDockExpanded(true)
    lensPeekActive.current = false
    originalShownRef.current = false
    setOriginalShown(false)
    setExportOpen(false)
    setMode('look')
  }, [hasImage, resetTransientChrome])

  useEffect(() => {
    if (!handoffActive) return
    // A lens held into a handoff is not reset here: the lens leaves with the
    // handoff and ends its own peek, which restores the processed view.
    resetTransientChrome()
    setPeeking(false)
  }, [handoffActive, resetTransientChrome])

  // The stage shows the split only while the lens holds it open, over the
  // photo or the reference scene. A reset leaves the scene the view it had
  // before the photo, which the lens closed with the photo did not open.
  useEffect(() => {
    if (compareSplitOpen || viewMode !== 'compare') return
    requestViewMode('processed')
  }, [compareSplitOpen, requestViewMode, viewMode])

  useEffect(() => {
    const shouldActivate =
      preferExportMode === true &&
      !preferExportModeWasActive.current &&
      hasImage
    preferExportModeWasActive.current = preferExportMode === true

    if (!shouldActivate) return
    resetTransientChrome()
    setExportOpen(true)
    setDockExpanded(true)
  }, [hasImage, preferExportMode, resetTransientChrome])

  useEffect(
    () => () => {
      if (immersiveStaggerTimer.current !== null) {
        clearTimeout(immersiveStaggerTimer.current)
      }
    },
    [],
  )

  const closeSheets = () => {
    setLooksSheet(null)
    setMoreOpen(false)
  }

  const onPeekChange = (p: boolean) => {
    if (p) {
      if (compareSplitOpenRef.current) return
      viewModeBeforePeek.current = 'processed'
      requestViewMode('original')
    } else {
      setPeeking(false)
      if (suppressNextPeekRestore.current) {
        suppressNextPeekRestore.current = false
        return
      }
      requestViewMode(
        compareSplitOpenRef.current
          ? viewModeBeforePeek.current
          : restingViewMode(),
      )
      return
    }
    setPeeking(p)
  }

  const setCompareSplitMode = (open: boolean) => {
    if (open && compareDisabled) return
    compareSplitOpenRef.current = open
    suppressNextPeekRestore.current = open
    viewModeBeforePeek.current = open ? 'compare' : 'processed'
    setPeeking(false)
    setCompareSplitOpen(open)
    requestViewMode(open ? 'compare' : 'processed')
  }

  // Holding the compare lens peeks the unprocessed RAW over the whole frame,
  // split or not, through the same view-mode path as the photo long-press.
  // Release restores whatever the lens toggle left in place.
  const startLensPeek = () => {
    if (compareDisabled || lensPeekActive.current) return
    lensPeekActive.current = true
    setPeeking(true)
    requestViewMode('original')
  }

  const endLensPeek = () => {
    if (!lensPeekActive.current) return
    lensPeekActive.current = false
    setPeeking(false)
    requestViewMode(restingViewMode())
  }

  // The CPU preview's lens: a tap pins the original or hands back the
  // processed photo. A hold still peeks, and its release returns here.
  const toggleOriginal = () => {
    if (compareDisabled || compareMode !== 'original') return
    const next = !originalShownRef.current
    originalShownRef.current = next
    setOriginalShown(next)
    requestViewMode(next ? 'original' : 'processed')
  }

  const clearImmersiveStagger = () => {
    if (immersiveStaggerTimer.current !== null) {
      clearTimeout(immersiveStaggerTimer.current)
      immersiveStaggerTimer.current = null
    }
  }

  const enterImmersive = () => {
    const wasStaggering = immersiveStaggerTimer.current !== null
    clearImmersiveStagger()
    if (!wasStaggering) {
      expandedBeforeImmersive.current = dockExpanded
    }
    if (dockExpanded && !prefersReduced) {
      setDockExpanded(false)
      immersiveStaggerTimer.current = setTimeout(() => {
        immersiveStaggerTimer.current = null
        setImmersive(true)
      }, IMMERSIVE_STAGGER_MS)
      return
    }
    setImmersive(true)
  }

  const exitImmersive = () => {
    clearImmersiveStagger()
    setImmersive(false)
    if (expandedBeforeImmersive.current) {
      if (prefersReduced) {
        setDockExpanded(true)
      } else {
        immersiveStaggerTimer.current = setTimeout(() => {
          immersiveStaggerTimer.current = null
          setDockExpanded(true)
        }, IMMERSIVE_STAGGER_MS)
      }
    }
  }

  const previewGesturesEnabled =
    hasImage && !handoffActive && !focusActive && !compareDisabled
  useMobilePreviewGestures(previewFrameEl ?? null, {
    enabled: previewGesturesEnabled,
    allowPeek: !compareSplitOpen && looksSheet === null && !moreOpen,
    onPeekChange,
    onTap: () => {
      if (looksSheet !== null || moreOpen) {
        closeSheets()
        return
      }
      if (immersive) exitImmersive()
      else enterImmersive()
    },
  })

  const openLooks = (view: 'overview' | 'look') => {
    if (editsLockedRef.current) return
    setLooksSheet(view)
  }

  const closeLooks = () => {
    setLooksSheet(null)
  }

  // Tools own the deck; Compare is a lens over the photo, so switching tools
  // never touches the split.
  const handleModeChange = (nextMode: MobileMode) => {
    if (editsLockedRef.current) return
    if (nextMode !== mode) dropOriginalPin()
    setExportOpen(false)
    setMode(nextMode)
    setLookView('strip')
    setDockExpanded(true)
  }

  // A contract to choose (export blocked on it, or Change contract on the
  // look's page): hand the deck to Look and open the contract there, with
  // the photo still in view.
  const openLookContract = () => {
    if (editsLockedRef.current) return
    closeSheets()
    setExportOpen(false)
    setMode('look')
    setLookView('contract')
    setDockExpanded(true)
  }

  // The look's page asks to edit its recipe: hand the deck to Look and open
  // the recipe there, with the photo in view.
  const openLookRecipe = () => {
    if (editsLockedRef.current) return
    closeSheets()
    setExportOpen(false)
    setMode('look')
    setLookView('recipe')
    setDockExpanded(true)
  }

  const openExport = () => {
    closeSheets()
    setExportOpen(true)
    setDockExpanded(true)
  }

  const closeExport = () => {
    setExportOpen(false)
  }

  const changeLookView = (view: MobileLookView) => {
    if (view !== 'strip' && editsLockedRef.current) return
    setLookView(view)
  }

  return {
    prefersReduced,
    mode,
    scrubField,
    moreOpen,
    looksSheet,
    lookView,
    lookImport,
    peeking,
    immersive,
    histogramOpen,
    dockExpanded,
    compareSplitOpen,
    originalShown,
    exportOpen,
    previewReleasedReady,
    handoffActive,
    focusActive,
    setScrubField: startScrub,
    setMoreOpen,
    setHistogramOpen,
    setDockExpanded,
    setCompareSplitMode,
    toggleOriginal,
    startLensPeek,
    endLensPeek,
    exitImmersive,
    openLooks,
    closeLooks,
    setLookView: changeLookView,
    openLookContract,
    openLookRecipe,
    handleModeChange,
    openExport,
    closeExport,
  }
}
