import { m } from 'motion/react'
import type { ComponentProps, ReactNode, RefObject } from 'react'

import { surfaceFade } from '~/lib/spring'

import { useRawToolAdjustments } from '../../hooks/useRawToolState'
import type { RawTransformFeature } from '../../hooks/useRawTransformFeature'
import type { ToolAvailability } from '../../services/surface/derive-tool-availability'
import { useRawToolCommands } from '../RawWorkflowContext'
import type { ScrubFieldId } from './AdjustListPanel'
import { AdjustListPanel } from './AdjustListPanel'
import type { MobileLookView, MobileMode } from './mobile-stage-layout'
import { isMobileListDeck } from './mobile-stage-layout'
import type { LookImportArm, MobileLookControls } from './MobileLookDeck'
import { MobileLookDeck } from './MobileLookDeck'
import { MobileModeDock } from './MobileModeDock'
import { TransformListPanel } from './TransformListPanel'

export function MobileLabModeDock({
  transform,
  availability,
  tabs,
  mode,
  exportOpen,
  panelVisibleWhileDisabled,
  expanded,
  disabled,
  scrubbing,
  prefersReduced,
  look,
  exportPanel,
  onModeChange,
  onCollapse,
  onScrubChange,
  onOpenLooks,
  lookView,
  onLookViewChange,
  lookImport,
  deckHeight,
  onTabBarHeightChange,
  onDeckNaturalHeightChange,
}: {
  transform?: RawTransformFeature
  /**
   * The mobile action policy the panels read. Reaching the deck at all is
   * gated separately, by `disabled`.
   */
  availability: ToolAvailability
  /** The tab bar is on screen: a photo is open and every tool with it. */
  tabs: boolean
  mode: MobileMode
  /** The export panel holds the deck instead of the active tool's panel. */
  exportOpen: boolean
  /**
   * The export panel keeps the deck while the tools are disabled: a running
   * export's progress, or the delivered result while the preview is released.
   */
  panelVisibleWhileDisabled?: boolean
  expanded: boolean
  disabled: boolean
  scrubbing: boolean
  prefersReduced: boolean
  look: MobileLookControls
  exportPanel: ReactNode
  onModeChange: (mode: MobileMode) => void
  onCollapse: () => void
  onScrubChange: (field: ScrubFieldId | null) => void
  onOpenLooks: (view: 'overview' | 'look') => void
  lookView: MobileLookView
  onLookViewChange: (view: MobileLookView) => void
  /** The import the Look deck waits on, kept here as the deck comes and goes. */
  lookImport: RefObject<LookImportArm | null>
  deckHeight?: number
  onTabBarHeightChange?: (height: number) => void
  onDeckNaturalHeightChange?: (height: number) => void
}) {
  return (
    <MobileModeDock
      showTransform={Boolean(transform)}
      tabs={tabs}
      mode={mode}
      exportOpen={exportOpen}
      panelVisibleWhileDisabled={panelVisibleWhileDisabled}
      expanded={expanded}
      disabled={disabled}
      onModeChange={onModeChange}
      onCollapse={onCollapse}
      scrubbing={scrubbing}
      lookView={lookView}
      deckHeight={deckHeight}
      onTabBarHeightChange={onTabBarHeightChange}
      onDeckNaturalHeightChange={onDeckNaturalHeightChange}
      panel={
        <m.div
          key={exportOpen ? 'export' : mode}
          // List tools fill the deck so their panels can h-full down and
          // run their own internal scroll. Other panels flow at their
          // natural height, which sizes the deck.
          className={
            isMobileListDeck(mode, exportOpen, lookView) ? 'h-full' : undefined
          }
          initial={{ opacity: 0, y: prefersReduced ? 0 : 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={surfaceFade}
        >
          {exportOpen ? (
            exportPanel
          ) : (
            <MobileLabModePanel
              transform={transform}
              availability={availability}
              mode={mode}
              look={look}
              scrubbing={scrubbing}
              onScrubChange={onScrubChange}
              onOpenLooks={onOpenLooks}
              lookView={lookView}
              onLookViewChange={onLookViewChange}
              lookImport={lookImport}
            />
          )}
        </m.div>
      }
    />
  )
}

function MobileLabModePanel({
  transform,
  availability,
  mode,
  look,
  scrubbing,
  onScrubChange,
  onOpenLooks,
  lookView,
  onLookViewChange,
  lookImport,
}: {
  transform?: RawTransformFeature
  availability: ToolAvailability
  mode: MobileMode
  look: MobileLookControls
  scrubbing: boolean
  onScrubChange: (field: ScrubFieldId | null) => void
  onOpenLooks: (view: 'overview' | 'look') => void
  lookView: MobileLookView
  onLookViewChange: (view: MobileLookView) => void
  lookImport: RefObject<LookImportArm | null>
}) {
  if (mode === 'transform') {
    return transform ? (
      <TransformListPanel
        feature={transform}
        availability={availability}
        scrubbing={scrubbing}
        onScrubChange={onScrubChange}
      />
    ) : null
  }

  if (mode === 'tone') {
    return (
      <MobileAdjustPanel onScrubChange={onScrubChange} scrubbing={scrubbing} />
    )
  }

  return (
    <MobileLookDeck
      look={look}
      onOpenLooks={onOpenLooks}
      view={lookView}
      onViewChange={onLookViewChange}
      importArm={lookImport}
      onScrubChange={onScrubChange}
    />
  )
}

/**
 * The Adjust list over the adjustments it edits. It reads them itself, so a
 * scrub step renders the list and leaves the dock and the chrome alone.
 */
function MobileAdjustPanel(
  props: Pick<
    ComponentProps<typeof AdjustListPanel>,
    'onScrubChange' | 'scrubbing'
  >,
) {
  const { tone, color, selectiveColor } = useRawToolAdjustments()
  const commands = useRawToolCommands()
  return (
    <AdjustListPanel
      tone={tone}
      color={color}
      selectiveColor={selectiveColor}
      onToneChange={commands.onToneChange}
      onToneReset={commands.onToneReset}
      onColorChange={commands.onColorChange}
      onColorReset={commands.onColorReset}
      onSelectiveColorChange={commands.onSelectiveColorChange}
      onSelectiveColorReset={commands.onSelectiveColorReset}
      {...props}
    />
  )
}
