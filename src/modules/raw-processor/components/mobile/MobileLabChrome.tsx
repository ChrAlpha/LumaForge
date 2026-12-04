import { lookSourceSha256 } from '@lumaforge/render-engine/manifest'
import { AnimatePresence, m } from 'motion/react'
import type { ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { clsxm } from '~/lib/cn'

import type { RawTransformFeature } from '../../hooks/useRawTransformFeature'
import type { ExportResultKind } from '../../model/export-result'
import { DOCK_SPRING } from '../../motion'
import type { ToolAvailability } from '../../services/surface/derive-tool-availability'
import { resetActiveHdrPreview } from '../../state/hdr-preview.atoms'
import { useRecipePickValue } from '../../state/recipe-pick.atoms'
import type { CpuPreviewNotice } from '../CpuPreviewBanner'
import { CpuPreviewBanner } from '../CpuPreviewBanner'
import type { RawRuntimeReadinessState } from '../raw-runtime-readiness'
import { computeMobileStageLayout } from './mobile-stage-layout'
import {
  COMPARE_LENS_POSITION,
  getLensHintPlacement,
  MobileCompareLens,
} from './MobileCompareLens'
import {
  getMobileExportActionState,
  MobileExportAction,
} from './MobileExportAction'
import {
  getCpuNoticePlacement,
  getCpuNoticeStyle,
  getPeekPillPlacement,
  MobileFloatingOverlays,
} from './MobileFloatingOverlays'
import { MobileLabModeDock } from './MobileLabModeDock'
import type { MobileLookControls } from './MobileLookDeck'
import { MobileLooksSheet } from './MobileLooksSheet'
import { isMobileDeckVisible } from './MobileModeDock'
import { MobileOpenRawAction } from './MobileOpenRawAction'
import { MobileTopbar } from './MobileTopbar'
import type { MobileLabViewMode } from './useMobileLabChromeController'
import { useMobileLabChromeController } from './useMobileLabChromeController'

/** Stage geometry the chrome publishes on the shell, in px. */
const STAGE_LAYOUT_VARS = [
  '--raw-stage-inset-top',
  '--raw-stage-inset-bottom',
  '--raw-topbar-height',
  '--raw-photo-top',
  '--raw-photo-left',
  '--raw-photo-width',
  '--raw-photo-height',
  '--raw-photo-right',
] as const
type StageLayoutVar = (typeof STAGE_LAYOUT_VARS)[number]

export function MobileLabChrome(props: {
  transform?: RawTransformFeature
  /** The shared action policy for the mobile surface. */
  availability: ToolAvailability
  canExport?: boolean
  hasImage: boolean
  /**
   * Something is on the stage to compare: the photo, or before one the
   * reference scene once it draws.
   */
  stageShown: boolean
  viewMode: MobileLabViewMode
  onViewModeChange: (mode: MobileLabViewMode) => void
  /**
   * False when the stage has no split surface (CPU preview); the lens then
   * toggles the original instead of opening a split.
   */
  compareSupported?: boolean
  fileName: string
  fileMeta: string
  onReplaceFile: () => void
  onResetSession: () => void
  isProcessing: boolean
  isExporting?: boolean
  /** Export progress, 0-100. */
  exportProgress?: number
  /** The kind of the export result on hand; null or unset without one. */
  exportResultKind?: ExportResultKind | null
  runtimeReadinessState?: RawRuntimeReadinessState
  onPrepareRuntime?: () => void
  cpuPreviewNotice?: CpuPreviewNotice
  look: MobileLookControls
  /**
   * Rendered in the deck while export is open. `onClose` hands the deck
   * back; `onChooseLookContract` hands it to Look's contract view.
   */
  exportPanel: (controls: {
    onClose: () => void
    onChooseLookContract: () => void
  }) => ReactNode
  /**
   * The File & pipeline details sheet, open while the chrome says so. It
   * reads the facts it lists itself.
   */
  moreSheet: (controls: { open: boolean; onClose: () => void }) => ReactNode
  previewSuspended?: boolean
  preferExportMode?: boolean
  previewFrameEl?: HTMLDivElement | null
  /** Width / height of the displayed preview; null while unknown. */
  photoAspect?: number | null
}) {
  const compareDisabled = props.transform?.active === true
  // Without a split surface (CPU preview) the lens toggles the original.
  const compareMode = props.compareSupported === false ? 'original' : 'split'
  const {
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
    setScrubField,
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
    setLookView,
    openLookContract,
    openLookRecipe,
    handleModeChange,
    openExport,
    closeExport,
  } = useMobileLabChromeController({
    hasImage: props.hasImage,
    isProcessing: props.isProcessing,
    previewSuspended: props.previewSuspended,
    preferExportMode: props.preferExportMode,
    previewFrameEl: props.previewFrameEl,
    viewMode: props.viewMode,
    onViewModeChange: props.onViewModeChange,
    compareDisabled,
    compareMode,
    appliedLookKey: props.look.page
      ? `${lookSourceSha256(props.look.page.source)}|${props.look.page.title}`
      : null,
  })
  // A pick waiting for a tap owns the photo, the lens on it included.
  const picking = useRecipePickValue() !== null
  const lensVisible =
    props.stageShown && !immersive && !focusActive && !handoffActive
  // Every lens gesture shows the original, so the lens is off where the
  // original view is refused: over a photo by a committed Transform, over
  // the reference scene until a look draws on it.
  const lensRefusal = props.availability.originalView.available
    ? null
    : props.availability.originalView.reason

  // The export panel's close button leaves with the panel; focus goes back
  // to the action that opened it rather than dropping to the body.
  const exportActionRef = useRef<HTMLButtonElement>(null)
  const closeExportPanel = () => {
    closeExport()
    exportActionRef.current?.focus({ preventScroll: true })
  }

  const isExporting = props.isExporting === true
  const exportActionState = getMobileExportActionState({
    canExport: props.canExport === true,
    isProcessing: props.isProcessing,
    isExporting,
    resultKind: props.exportResultKind ?? null,
  })
  // The deck's own visibility rule, shared with the dock: tools are disabled
  // where the edit policy refuses them, while the pipeline is busy and while
  // export holds the preview released (an edit would discard the delivered
  // JPEG). Only the export panel keeps the deck then, for a running export's
  // progress or the delivered result; closing it leaves the deck empty
  // rather than hand it to a tool.
  // Before a photo the deck holds Look alone, which a look change gates.
  const toolsDisabled = props.hasImage
    ? !props.availability.edit.available
    : !props.availability.lookChange.available
  const exportPanelHeld = exportOpen && (isExporting || previewReleasedReady)
  const deckVisible = isMobileDeckVisible({
    expanded: dockExpanded,
    disabled: toolsDisabled,
    panelVisibleWhileDisabled: exportPanelHeld,
  })
  const exportPanelVisible = exportOpen && deckVisible
  useEffect(() => {
    if (exportPanelVisible) return resetActiveHdrPreview
  }, [exportPanelVisible])

  // The Look strip lists every online look, so its first time on screen is
  // the first use of the catalogs. On screen means the deck expanded on
  // Look's strip, over a photo or the reference scene, and the chrome not
  // receded: a deck that is mounted but collapsed, borrowed by export,
  // showing the inline contract or leaving the screen does not count.
  // Activation skips a catalog already requested, so coming back to the
  // strip asks for nothing new.
  const lookStripVisible =
    !immersive &&
    deckVisible &&
    !exportOpen &&
    mode === 'look' &&
    lookView === 'strip'
  const activateCatalogs = props.look.onlineLutSources?.activateCatalogs
  useEffect(() => {
    if (lookStripVisible) activateCatalogs?.()
  }, [activateCatalogs, lookStripVisible])

  // Photo-first stage layout. The stage region is sized to the photo, so the
  // frame's centring anchors it under the topbar, and the deck takes what the
  // photo leaves. Inputs are chrome geometry and tool / deck state only: a
  // scrub never resizes the photo. The stage reads the insets from the shell
  // (raw-lab.css); overlays read the photo rect.
  const chromeRef = useRef<HTMLDivElement>(null)
  // The look's page asked for the deck (Edit recipe, Change contract): once
  // the sheet has closed, focus goes to the deck view's back control rather
  // than back to what opened the sheet.
  const deckFocusOnClose = useRef(false)
  const [shellSize, setShellSize] = useState({ width: 0, height: 0 })
  const [topbarHeight, setTopbarHeight] = useState(0)
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [deckNaturalHeight, setDeckNaturalHeight] = useState(0)
  const layout = computeMobileStageLayout({
    viewportWidth: shellSize.width,
    viewportHeight: shellSize.height,
    topbarHeight,
    dockBarHeight: tabBarHeight,
    photoAspect: props.photoAspect ?? null,
    tool: mode,
    lookView,
    deck: deckVisible ? 'expanded' : 'collapsed',
    exportOpen,
    deckNaturalHeight,
    immersive,
  })
  const { insetTop, insetBottom } = layout
  const {
    top: photoTop,
    left: photoLeft,
    width: photoWidth,
    height: photoHeight,
  } = layout.photoRect
  const cpuNoticePlacement = getCpuNoticePlacement(photoWidth, lensVisible)

  useLayoutEffect(() => {
    const chrome = chromeRef.current
    if (!chrome) return
    const shell = chrome.closest<HTMLElement>('[data-raw-lab-shell]') ?? chrome
    const measure = () =>
      setShellSize((current) =>
        current.width === shell.clientWidth &&
        current.height === shell.clientHeight
          ? current
          : { width: shell.clientWidth, height: shell.clientHeight },
      )
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  // Values are overwritten in place as the layout moves; removing them
  // between updates would let the stage start a transition toward 0.
  useLayoutEffect(() => {
    const shell = chromeRef.current?.closest<HTMLElement>(
      '[data-raw-lab-shell]',
    )
    if (!shell) return
    return () => {
      for (const name of STAGE_LAYOUT_VARS) shell.style.removeProperty(name)
    }
  }, [])

  useLayoutEffect(() => {
    const shell = chromeRef.current?.closest<HTMLElement>(
      '[data-raw-lab-shell]',
    )
    if (!shell) return
    const vars: Record<StageLayoutVar, number> = {
      '--raw-stage-inset-top': insetTop,
      '--raw-stage-inset-bottom': insetBottom,
      '--raw-topbar-height': topbarHeight,
      '--raw-photo-top': photoTop,
      '--raw-photo-left': photoLeft,
      '--raw-photo-width': photoWidth,
      '--raw-photo-height': photoHeight,
      '--raw-photo-right': Math.max(
        0,
        shellSize.width - photoLeft - photoWidth,
      ),
    }
    for (const [name, value] of Object.entries(vars)) {
      shell.style.setProperty(name, `${value}px`)
    }
  }, [
    insetBottom,
    insetTop,
    photoHeight,
    photoLeft,
    photoTop,
    photoWidth,
    shellSize.width,
    topbarHeight,
  ])

  const lensSubject = props.hasImage ? 'photo' : 'scene'

  return (
    <div
      ref={chromeRef}
      className="pointer-events-none absolute inset-0 z-20"
      data-mobile-lab-chrome
      data-stage-inset-top={insetTop}
      data-stage-inset-bottom={insetBottom}
      data-deck-height={layout.deckHeight}
      data-focus={focusActive ? 'true' : 'false'}
      data-peek={peeking || undefined}
      style={COMPARE_LENS_POSITION}
    >
      {/* Long-press peek on the photo is wired via `useMobilePreviewGestures`
          so it shares the DOM target with pinch / pan. The compare lens is
          the explicit RAW-vs-finished control: it is orthogonal to the dock
          tools, so the split survives tool switches. */}
      {/* A pick owns the photo at once: the lens leaves without an exit,
          so it never takes a tap meant for the photo. */}
      {!picking && (
        <AnimatePresence>
          {lensVisible && (
            <MobileCompareLens
              key="compare-lens"
              mode={compareMode}
              splitOn={
                compareMode === 'original' ? originalShown : compareSplitOpen
              }
              subject={lensSubject}
              refusal={lensRefusal}
              onToggle={
                compareMode === 'original'
                  ? toggleOriginal
                  : () => setCompareSplitMode(!compareSplitOpen)
              }
              onPeekStart={startLensPeek}
              onPeekEnd={endLensPeek}
              hintPlacement={getLensHintPlacement(photoWidth, lensSubject)}
            />
          )}
        </AnimatePresence>
      )}

      <MobileFloatingOverlays
        immersive={immersive}
        focusActive={focusActive}
        hasImage={props.hasImage}
        handoffActive={handoffActive}
        peeking={peeking}
        histogramOpen={histogramOpen}
        scrubField={scrubField}
        manualTransform={props.transform?.preview.manual}
        onExitImmersive={exitImmersive}
        lensVisible={lensVisible}
        peekPlacement={getPeekPillPlacement(photoWidth, lensVisible)}
      />

      {/* Topbar + dock recede together as one surface when immersive takes over,
          instead of hard-unmounting behind the overlay.
          `initial={false}`: present on first load (no page-load choreography),
          fades only on the immersive toggle. */}
      <AnimatePresence initial={false}>
        {!immersive && (
          <m.div
            key="mobile-chrome"
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={DOCK_SPRING}
          >
            <MobileTopbar
              hasImage={props.hasImage}
              fileName={props.fileName}
              fileMeta={props.fileMeta}
              histogramShown={histogramOpen}
              onToggleHistogram={() => setHistogramOpen((v) => !v)}
              onReplaceFile={props.onReplaceFile}
              onOpenFileDetails={() => setMoreOpen(true)}
              onResetSession={props.onResetSession}
              runtimeReadinessState={props.runtimeReadinessState}
              exportAction={
                props.hasImage ? (
                  <MobileExportAction
                    ref={exportActionRef}
                    state={exportActionState}
                    progress={props.exportProgress}
                    expanded={exportPanelVisible}
                    disabled={!props.availability.exportEntry.available}
                    onClick={exportPanelVisible ? closeExport : openExport}
                  />
                ) : (
                  <MobileOpenRawAction
                    onOpen={props.onReplaceFile}
                    onPrepareRuntime={props.onPrepareRuntime}
                  />
                )
              }
              scrubbing={focusActive}
              onHeightChange={setTopbarHeight}
            />
            {/* Sits on the photo, 8px inside its top edge and clear of the
                lens, instead of taking a row of the page grid. Stacks under
                the lens (16), the histogram card (15) and the sheets the
                user opens. A peek wants the photo clean, and a pick its
                own line and taps, so the notice steps aside while either
                lasts. It speaks of the photo's preview, so
                the reference scene, whose compare works on the CPU too,
                shows its caption without it. */}
            {props.hasImage && props.cpuPreviewNotice && (
              <CpuPreviewBanner
                {...props.cpuPreviewNotice}
                density="compact"
                placement={cpuNoticePlacement}
                style={getCpuNoticeStyle(cpuNoticePlacement)}
                className={clsxm(
                  'pointer-events-auto absolute z-[13] transition-[top,right,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                  (peeking || picking) && 'pointer-events-none opacity-0',
                )}
              />
            )}
            {/* Before a RAW there is no tab bar: Look is the one tool, and
                its deck tries looks on the reference scene. */}
            <MobileLabModeDock
              transform={props.transform}
              availability={props.availability}
              tabs={props.hasImage}
              mode={mode}
              exportOpen={exportOpen}
              panelVisibleWhileDisabled={exportPanelHeld}
              expanded={dockExpanded}
              disabled={toolsDisabled}
              onModeChange={handleModeChange}
              onCollapse={() => setDockExpanded(false)}
              scrubbing={focusActive}
              prefersReduced={prefersReduced}
              look={props.look}
              exportPanel={props.exportPanel({
                onClose: closeExportPanel,
                onChooseLookContract: openLookContract,
              })}
              onScrubChange={setScrubField}
              onOpenLooks={openLooks}
              lookView={lookView}
              onLookViewChange={setLookView}
              lookImport={lookImport}
              deckHeight={layout.deckHeight}
              onTabBarHeightChange={setTabBarHeight}
              onDeckNaturalHeightChange={setDeckNaturalHeight}
            />
          </m.div>
        )}
      </AnimatePresence>

      <MobileLooksSheet
        openOn={handoffActive ? null : looksSheet}
        onClose={closeLooks}
        look={props.look}
        onChangeContract={() => {
          deckFocusOnClose.current = true
          openLookContract()
        }}
        onEditRecipe={() => {
          deckFocusOnClose.current = true
          openLookRecipe()
        }}
        onCloseAutoFocus={(event) => {
          if (!deckFocusOnClose.current) return
          deckFocusOnClose.current = false
          event.preventDefault()
          chromeRef.current
            ?.querySelector<HTMLElement>(
              '[data-mobile-look-deck] header button',
            )
            ?.focus({ preventScroll: true })
        }}
      />

      {props.moreSheet({
        open: props.hasImage && !handoffActive && moreOpen,
        onClose: () => setMoreOpen(false),
      })}
    </div>
  )
}
