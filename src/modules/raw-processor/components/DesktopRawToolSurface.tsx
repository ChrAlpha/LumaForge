import type { ComponentProps, ReactNode } from 'react'
import { useMemo, useState } from 'react'

import {
  isRawLibraryColumnViewport,
  useScrollEdgeFade,
  useViewport,
} from '~/hooks/common'
import { useI18n } from '~/lib/i18n'

import {
  useRawToolAdjustments,
  useRawToolHdrExport,
  useRawToolIntensity,
  useRawToolStatus,
} from '../hooks/useRawToolState'
import { canKeepLook } from '../services/look/active-look'
import { histogramClippingLabels } from '../services/preview/histogram-clipping'
import { strengthLookReason } from '../services/surface/raw-reason'
import {
  useRawPreviewHistogram,
  useRawPreviewStats,
  useRawToolCommands,
  useRawWorkflowContext,
} from './RawWorkflowContext'
import { useLookStage } from './ReferenceRenderContext'
import { HistogramTool } from './shared/HistogramTool'
import { LookCompileSection } from './shared/LookCompileSection'
import { LookVerifySection } from './shared/LookVerifySection'
import { AdjustTool } from './tools/AdjustTool'
import { CompareTool } from './tools/CompareTool'
import { DesktopStrengthRow } from './tools/DesktopStrengthRow'
import { ExportTool } from './tools/ExportTool'
import { FileFactsTool } from './tools/FileFactsTool'
import { DesktopLookLibrary } from './tools/library/DesktopLookLibrary'
import { LookPage } from './tools/look/LookPage'
import { RecipeSection } from './tools/look/RecipeSection'
import { ToolCard, ToolCardStack } from './tools/ToolCard'
import { TransformTool } from './tools/TransformTool'

export function DesktopRawToolSurface() {
  const props = useRawWorkflowContext()
  const commands = useRawToolCommands()
  const { isExporting } = useRawToolStatus()
  const hdrExport = useRawToolHdrExport()
  const { t } = useI18n()
  // Each control is off exactly where the shared action policy refuses its
  // action. Reset returns the stage to its split, so it is off where the
  // stage has none: the CPU preview, or a committed Transform.
  const availability = props.toolAvailability.desktop
  const editorDisabled = !availability.edit.available
  const lookChangeDisabled = !availability.lookChange.available
  const strengthDisabled = !availability.strength.available
  const compareResetDisabled = !availability.splitReset.available
  // Wide enough, the library is a column of its own beside the stage.
  const libraryColumn = useViewport(isRawLibraryColumnViewport)
  const lookStage = useLookStage(props.hasImage)

  return (
    <DesktopToolAside
      ariaLabel={t('raw.tools.aria')}
      exportBlock={
        <section
          aria-label={t('raw.export.title')}
          data-raw-export-block="persistent"
          data-raw-export-ready={props.canExport ? 'true' : 'false'}
          // The buttons hold the foot of the rail; a note or a result grows
          // the block upward instead of shifting them.
          className="grid min-h-[104px] content-end bg-lf-on-photo-bg px-3 py-3"
        >
          <ExportTool
            canExport={props.canExport}
            disabledReason={props.disabledReason}
            canPreviewExport={props.canPreviewExport}
            previewExportDisabledReason={props.previewExportDisabledReason}
            isProcessing={props.isProcessing}
            isExporting={isExporting}
            onExport={commands.onExport}
            onPreviewExport={commands.onPreviewExport}
            exportResult={props.exportResult}
            exportShareCapability={props.exportShareCapability}
            interruptionNote={props.interruptionNote}
            onShareExport={commands.onShareExport}
            onDownloadExport={commands.onDownloadExport}
            onDownloadExportManifest={commands.onDownloadExportManifest}
            onCopyExport={commands.onCopyExport}
            hdrExport={hdrExport}
            hdrExportDisabled={!availability.hdrExport.available}
            onHdrExportChange={commands.onHdrExportChange}
            hasImage={props.hasImage}
            hdrPreview={availability.hdrPreview}
            onHdrPreviewChange={commands.onHdrPreviewChange}
          />
        </section>
      }
    >
      <ToolCardStack ariaLabel={t('raw.tools.aria')}>
        <DesktopHistogramCard />
        {!libraryColumn && (
          <ToolCard id="library" title={t('raw.library.title')}>
            <DesktopLookLibrary />
          </ToolCard>
        )}
        <ToolCard id="look" title={t('raw.look.title')}>
          <LookPage
            page={props.lookPage}
            stage={lookStage}
            lookContract={props.lookContract}
            previewLookReason={props.previewLookReason}
            disabled={lookChangeDisabled}
            canKeep={canKeepLook(
              props.lookPage,
              props.lookLibrary.status === 'ready',
            )}
            onContractTry={commands.onLookContractTry}
            onKeep={commands.onLookKeep}
            onExport={commands.onLookExport}
            onRemove={commands.onLookRemove}
            onClear={commands.onLookClear}
          />
          {/* A recipe is edited where it is shown: its points and targets. */}
          <div className="mt-3 empty:hidden">
            <RecipeSection commands={commands} disabled={lookChangeDisabled} />
          </div>
          <div className="mt-3">
            <DesktopLookStrength
              onIntensityChange={commands.onIntensityChange}
              disabled={strengthDisabled}
              reason={strengthLookReason(availability.strength.reason)}
            />
          </div>
          {/* Compile bakes the strength set just above; Verify measures a
              file against the look, whatever the strength. */}
          {props.lookPage && (
            <div className="mt-3 grid gap-4 pt-3 shadow-[inset_0_1px_0_oklch(0.96_0.006_255/0.06)]">
              <LookCompileSection
                page={props.lookPage}
                library={props.lookLibrary.status}
                disabled={lookChangeDisabled}
                commands={commands}
                density="pointer"
                headingLevel={4}
              />
              <LookVerifySection
                page={props.lookPage}
                disabled={lookChangeDisabled}
                commands={commands}
                density="pointer"
                headingLevel={4}
              />
            </div>
          )}
        </ToolCard>
        <ToolCard id="adjust" title={t('raw.adjust.title')}>
          <DesktopAdjust
            disabled={editorDisabled}
            onToneChange={commands.onToneChange}
            onToneReset={commands.onToneReset}
            onColorChange={commands.onColorChange}
            onColorReset={commands.onColorReset}
            onSelectiveColorChange={commands.onSelectiveColorChange}
            onSelectiveColorReset={commands.onSelectiveColorReset}
          />
        </ToolCard>
        {props.transform && (
          <ToolCard id="transform" title={t('raw.transform.title')}>
            <TransformTool
              feature={props.transform}
              availability={availability}
            />
          </ToolCard>
        )}
        <ToolCard id="compare" title={t('raw.compare.title')}>
          <CompareTool
            disabled={compareResetDisabled}
            onCompareReset={commands.onCompareReset}
          />
        </ToolCard>
        <ToolCard id="fileFacts" title={t('raw.fileFacts.title')}>
          <DesktopFileFacts
            supportLevel={props.supportLevel}
            metadata={props.metadata}
          />
        </ToolCard>
      </ToolCardStack>
    </DesktopToolAside>
  )
}

// The histogram is read where it is drawn: each preview render replaces it,
// and only the clipping in the card's header and the plot render again, not
// the card or its accordion item.
function DesktopHistogramCard() {
  const { t } = useI18n()
  const meta = useMemo(() => <DesktopHistogramClipping />, [])
  const body = useMemo(() => <DesktopHistogram />, [])
  return (
    <ToolCard id="histogram" title={t('raw.histogram.title')} meta={meta}>
      {body}
    </ToolCard>
  )
}

function DesktopHistogramClipping() {
  const histogram = useRawPreviewHistogram()
  const { t } = useI18n()
  if (histogram.state !== 'ready') return null
  const clipping = histogramClippingLabels(histogram, t)
  return `${clipping.shadows} · ${clipping.highlights}`
}

function DesktopHistogram() {
  return <HistogramTool histogram={useRawPreviewHistogram()} />
}

// The adjustment values are read where they are drawn: a scrub rerenders
// the section it moves, not the rail around it.
function DesktopLookStrength(
  props: Omit<ComponentProps<typeof DesktopStrengthRow>, 'intensity'>,
) {
  return <DesktopStrengthRow {...props} intensity={useRawToolIntensity()} />
}

function DesktopAdjust(
  props: Omit<
    ComponentProps<typeof AdjustTool>,
    'tone' | 'color' | 'selectiveColor'
  >,
) {
  const { tone, color, selectiveColor } = useRawToolAdjustments()
  return (
    <AdjustTool
      {...props}
      tone={tone}
      color={color}
      selectiveColor={selectiveColor}
    />
  )
}

function DesktopToolAside({
  ariaLabel,
  children,
  exportBlock,
}: {
  ariaLabel: string
  children: ReactNode
  exportBlock: ReactNode
}) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null)
  useScrollEdgeFade(scrollEl)

  return (
    <aside
      className="raw-tool-surface relative grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden bg-lf-on-photo-bg-strong p-0 text-lf-on-photo-ink max-[980px]:max-h-[min(42svh,390px)]"
      data-raw-tool-surface="raw-finishing"
      data-raw-desktop-chrome="on-photo-tools"
      data-raw-desktop-density="linear-compact"
      data-raw-desktop-input="mouse-keyboard"
      aria-label={ariaLabel}
    >
      <div
        ref={setScrollEl}
        className="min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-2.5 py-2"
        data-raw-tool-scroll
      >
        {children}
      </div>
      <div>{exportBlock}</div>
    </aside>
  )
}

// The preview stats are read where they are named: a new render timing
// renders the file facts, not the rail.
function DesktopFileFacts(
  props: Omit<ComponentProps<typeof FileFactsTool>, 'stats'>,
) {
  const stats = useRawPreviewStats()
  return <FileFactsTool {...props} stats={stats} />
}
