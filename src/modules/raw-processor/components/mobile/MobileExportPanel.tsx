import {
  AlertTriangle,
  ChevronRight,
  Copy,
  Download,
  FileJson,
  Share2,
  X,
} from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import { useId, useState } from 'react'

import { Checkbox } from '~/components/ui/checkbox'
import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'
import { surfaceFade } from '~/lib/spring'

import { formatBytes } from '../../format-bytes'
import type {
  ExportResult,
  ExportShareCapability,
} from '../../model/export-result'
import { TAP_SPRING } from '../../motion'
import { manifestActionTitleKey } from '../../services/export/manifest-state-copy'
import type { HdrPreviewChoice } from '../../services/preview/hdr-preview-output'
import type { ActionAvailability } from '../../services/surface/derive-tool-availability'
import {
  deriveExportPanelState,
  exportProgressPercent,
} from '../../services/surface/export-panel-state'
import type {
  FullExportActionReason,
  HqExportActionReason,
} from '../../services/surface/raw-reason'
import { exportCopyActionLabel } from '../../services/surface/raw-reason'
import type { ExportInterruptionNote } from '../RawWorkflowContext'
import { EXPORT_INTERRUPTION_NOTE_COPY } from '../RawWorkflowContext'
import { CHECKBOX_CHROME } from '../shared/checkbox-chrome'
import { HdrPreviewControl } from '../shared/HdrPreviewControl'
import type { MobileExportRecap } from './export-recap'

// The standard ease over 220ms, so the idle/busy/done transitions read as
// one move rather than a hard snap.
const PANEL_TRANSITION = { ...surfaceFade, duration: 0.22 }

// A running export's button keeps its plate readable: the disabled fade
// would read as refused while it is the one thing working.
const RUNNING_BUTTON_CLASS =
  'relative overflow-hidden disabled:cursor-progress disabled:text-lf-on-photo-ink/85'

/** The running export's progress, filling along the foot of its button. */
function ExportProgressHairline({ percent }: { percent: number }) {
  return (
    <span
      aria-hidden="true"
      data-export-progress
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-lf-green transition-transform duration-200 ease-lf-standard motion-reduce:transition-none"
      style={{ transform: `scaleX(${percent / 100})` }}
    />
  )
}

function BusySpinner() {
  const reduced = useReducedMotion() ?? false
  return (
    <m.span
      aria-hidden="true"
      className="size-4 rounded-full border-2 border-lf-on-surface/30 border-t-lf-on-surface"
      animate={reduced ? undefined : { rotate: 360 }}
      transition={
        reduced
          ? undefined
          : { duration: 0.8, ease: 'linear', repeat: Infinity }
      }
    />
  )
}

function ExportResultAction(props: {
  icon: typeof Share2
  label: string
  // Full descriptive name for assistive tech / hover when the visible face is
  // trimmed to fit the three-up row (e.g. "Copy" face, "Copy preview-size
  // image" accessible name). Visible label stays a substring so WCAG 2.5.3
  // (label in name) holds.
  srLabel?: string
  onClick?: () => void | Promise<void>
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      aria-label={props.srLabel}
      title={props.srLabel ?? props.label}
      className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 rounded-md border border-lf-on-photo-bord-soft bg-lf-on-photo-bg px-2 text-[0.74rem] font-semibold text-lf-on-photo-ink transition-colors enabled:hover:bg-[oklch(0.96_0.006_255/0.08)] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <props.icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{props.label}</span>
    </button>
  )
}

/** Marks the look's name in its recap template; never part of a name. */
const LOOK_NAME_SLOT = '\u2063'

/**
 * Cut the localized look line around the name, so the name alone truncates
 * and the strength after it always shows, in whatever order a locale puts
 * them.
 */
function splitLookRecap(line: string, name: string) {
  const at = line.indexOf(LOOK_NAME_SLOT)
  if (at < 0) return { lead: line, name: '', tail: '' }
  return {
    lead: line.slice(0, at),
    name,
    tail: line.slice(at + LOOK_NAME_SLOT.length),
  }
}

/**
 * One quiet line pair before the export button that says what will be
 * written, from state only: the JPEG that can be written (and the
 * full-resolution size when known), then the look, the Adjust fields moved
 * off neutral, and an applied Transform. Nothing here is a promise the
 * export does not keep.
 */
function ExportRecapLines({ recap }: { recap: MobileExportRecap }) {
  const { t } = useI18n()
  const details = [
    recap.adjustments > 0
      ? recap.adjustments === 1
        ? t('raw.mobile.export.recap.adjustmentsOne')
        : t('raw.mobile.export.recap.adjustments', {
            count: recap.adjustments,
          })
      : null,
    recap.transformApplied ? t('raw.mobile.export.recap.transform') : null,
  ].filter((item): item is string => item !== null)
  const look = recap.look
    ? splitLookRecap(
        t('raw.mobile.export.recap.look', {
          name: LOOK_NAME_SLOT,
          strength:
            recap.look.percent === 0
              ? t('raw.strength.off')
              : `${recap.look.percent}%`,
        }),
        recap.look.name,
      )
    : null

  return (
    <p
      data-export-recap
      className="m-0 grid gap-0.5 px-0.5 text-[0.72rem] leading-snug text-lf-on-photo-ink/68 tabular-nums"
    >
      {/* Only what can be written: full resolution when it can run, the
          HQ preview when only that can, and no output line otherwise. */}
      {recap.output === 'full-resolution' ? (
        <span className="truncate">
          {t('raw.mobile.export.recap.fullRes')}
          {recap.size && (
            <>
              {' · '}
              {recap.size.width}×{recap.size.height}
            </>
          )}
        </span>
      ) : recap.output === 'hq-preview' ? (
        <span className="truncate">{t('raw.mobile.export.previewOnly')}</span>
      ) : null}
      {/* Each part is a flex item, and a flex item drops the white space
          it starts with: parts that open on a separator keep it with
          whitespace-pre. */}
      <span className="flex min-w-0 whitespace-nowrap">
        {look ? (
          <>
            <span className="min-w-0 truncate">
              {look.lead}
              {look.name}
            </span>
            <span className="shrink-0 whitespace-pre">{look.tail}</span>
          </>
        ) : (
          <span className="shrink-0">
            {t('raw.mobile.export.recap.noLook')}
          </span>
        )}
        {details.length > 0 && (
          <span className="shrink-0 whitespace-pre">{` · ${details.join(' · ')}`}</span>
        )}
      </span>
    </p>
  )
}

export function MobileExportPanel(props: {
  canExport: boolean
  disabledReason?: FullExportActionReason
  canPreviewExport?: boolean
  previewExportDisabledReason?: HqExportActionReason
  isProcessing: boolean
  onExport: () => void
  onPreviewExport?: () => void | Promise<void>
  exportResult: ExportResult | null
  exportShareCapability: ExportShareCapability
  /**
   * A hint for the next export the user starts, never an action: the panel
   * offers no file picker for it.
   */
  interruptionNote?: ExportInterruptionNote | null
  onShareExport: () => void | Promise<void>
  onDownloadExport: () => void
  onDownloadExportManifest?: () => void | Promise<void>
  onCopyExport: () => void | Promise<void>
  /** A full-resolution or HQ export is running (not just any processing). */
  isExporting?: boolean
  /** Export progress, 0-100, shown beside the title while exporting. */
  progress?: number
  /** Hands the deck back to the tool that held it before export opened. */
  onClose?: () => void
  /** What the full-resolution export will write; omitted, no recap. */
  recap?: MobileExportRecap
  /**
   * Set when the applied LUT's colour contract is what blocks export: the
   * panel offers to go and choose it.
   */
  onChooseLookContract?: () => void
  /** The full-resolution export also writes the HDR gain map. */
  hdrExport?: boolean
  hdrExportDisabled?: boolean
  onHdrExportChange?: (on: boolean) => void
  /** A photo is loaded, so the HDR preview views have one to draw. */
  hasImage?: boolean
  /** The action policy's decision on the HDR preview views. */
  hdrPreview?: ActionAvailability
  onHdrPreviewChange?: (choice: HdrPreviewChoice) => void
}) {
  const { t } = useI18n()
  const previewReasonId = useId()
  const titleId = useId()
  const hdrHintId = useId()
  const hdrExport = props.hdrExport === true
  const isExporting = props.isExporting === true
  // Both exports run under one workflow status, so the panel remembers
  // which button started the one running.
  const [startedKind, setStartedKind] = useState<'full' | 'hq'>('full')
  const panel = deriveExportPanelState(
    {
      canExport: props.canExport,
      disabledReason: props.disabledReason,
      canPreviewExport: props.canPreviewExport,
      previewExportDisabledReason: props.previewExportDisabledReason,
      isProcessing: props.isProcessing,
      isExporting,
      startedKind,
      interruptionNote: props.interruptionNote,
      resultKind: props.exportResult?.kind,
    },
    t,
  )
  const { runningKind, interruptionNote } = panel
  const percent = exportProgressPercent(props.progress)
  // Only a result that names its kind takes that kind's title. An HQ
  // preview result is the bounded compromise and never takes the
  // full-resolution "Exported" title, and a result that names no kind takes
  // neither.
  const title = isExporting
    ? t('raw.mobile.export.exporting')
    : panel.resultKind === 'hq-preview'
      ? t('raw.mobile.export.previewDone')
      : panel.resultKind === 'full-resolution'
        ? t('raw.mobile.export.done')
        : t('raw.export.title')
  const unavailableReason = panel.fullReason
  const copyButtonLabel = exportCopyActionLabel(
    props.exportResult?.copyCapability,
    t,
  )
  const showUnavailableReason = unavailableReason !== null
  // A block caused by the LUT's colour contract reads in amber, the
  // contract colour, and offers the route into the contract. Every other
  // block stays neutral.
  const contractBlock =
    showUnavailableReason && Boolean(props.onChooseLookContract)
  const previewUnavailableReason = panel.previewReason
  const previewExportDisabled =
    !props.canPreviewExport || props.isProcessing || !props.onPreviewExport
  const showPreviewUnavailableReason = previewUnavailableReason !== null

  const body = props.exportResult ? (
    <m.div
      key="result"
      data-mobile-substrate="glass-panel"
      className="grid gap-3 rounded-md border border-lf-on-photo-bord-soft bg-lf-on-photo-bg p-3.5 text-lf-on-photo-ink"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={PANEL_TRANSITION}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5">
        <span className="grid size-5 place-items-center text-lf-green-soft">
          <Download aria-hidden="true" className="size-5" />
        </span>
        <div className="grid min-w-0 gap-1">
          <h3
            className="m-0 truncate text-[0.88rem] font-semibold"
            title={props.exportResult.filename}
          >
            {panel.resultKind === 'hq-preview'
              ? t('raw.export.previewReady')
              : panel.resultKind === 'full-resolution'
                ? t('raw.export.fileReady', {
                    filename: props.exportResult.filename,
                  })
                : props.exportResult.filename}
          </h3>
          <p className="m-0 text-[0.7rem] text-lf-on-photo-ink/68 tabular-nums">
            {props.exportResult.width} x {props.exportResult.height} ·{' '}
            {formatBytes(props.exportResult.size)}
            {props.exportResult.identity?.hdrGainMap && (
              <span data-export-result-hdr>
                {' · '}
                {t('raw.export.hdr.label')}
              </span>
            )}
          </p>
        </div>
      </div>
      <div
        className={
          props.exportResult.manifestState
            ? 'grid grid-cols-2 gap-1.5'
            : 'grid grid-cols-3 gap-1.5'
        }
      >
        <ExportResultAction
          icon={Share2}
          label={t('raw.export.share')}
          disabled={!props.exportShareCapability.available}
          onClick={props.onShareExport}
        />
        <ExportResultAction
          icon={Download}
          label={t('raw.export.download')}
          onClick={props.onDownloadExport}
        />
        <ExportResultAction
          icon={Copy}
          label={t('raw.export.copy')}
          srLabel={copyButtonLabel}
          disabled={props.exportResult.copyCapability.mode === 'unavailable'}
          onClick={props.onCopyExport}
        />
        {props.exportResult.manifestState ? (
          <ExportResultAction
            icon={FileJson}
            label={t('raw.export.downloadManifest')}
            srLabel={t(
              manifestActionTitleKey(props.exportResult.manifestState),
            )}
            disabled={
              props.exportResult.manifestState.status !== 'ready' ||
              !props.onDownloadExportManifest
            }
            onClick={props.onDownloadExportManifest}
          />
        ) : null}
      </div>
    </m.div>
  ) : (
    <m.div
      key="idle"
      className="grid gap-2.5 px-0.5 py-0.5"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={PANEL_TRANSITION}
    >
      {/* A blocked export is a state to explain, not a destructive act:
          rose stays reserved for destructive intent, and the icon plus the
          words carry the state, never the colour alone. Neutral lift-soft
          well, or amber when the cause is a colour contract. */}
      {showUnavailableReason && (
        <div
          data-export-unavailable-reason
          data-tone={contractBlock ? 'contract' : 'neutral'}
          className={clsxm(
            'grid grid-cols-[18px_1fr] gap-2 rounded-md px-2.5 py-2',
            contractBlock
              ? 'bg-lf-amber/10'
              : 'bg-[oklch(0.96_0.006_255/0.05)]',
          )}
        >
          <AlertTriangle
            aria-hidden="true"
            className={clsxm(
              'mt-0.5 size-4',
              contractBlock ? 'text-lf-amber' : 'text-lf-on-photo-ink/72',
            )}
          />
          <span
            className={clsxm(
              'block text-[0.72rem] leading-snug',
              contractBlock ? 'text-lf-amber-soft' : 'text-lf-on-photo-ink/80',
            )}
          >
            {unavailableReason}
          </span>
        </div>
      )}
      {contractBlock && (
        <m.button
          type="button"
          data-export-choose-lut-contract
          whileTap={{ y: 0.5 }}
          transition={TAP_SPRING}
          onClick={props.onChooseLookContract}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-lf-amber/10 px-3 text-[0.8rem] font-semibold text-lf-amber-soft transition-colors hover:bg-lf-amber/15 hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-lf-green/80"
        >
          {t('raw.mobile.lut.chooseContract')}
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </m.button>
      )}
      {interruptionNote && (
        <p
          data-export-interruption
          className="m-0 px-0.5 text-[0.72rem] leading-snug text-lf-on-photo-ink/72"
        >
          {t(EXPORT_INTERRUPTION_NOTE_COPY[interruptionNote.kind])}
        </p>
      )}
      {props.recap && <ExportRecapLines recap={props.recap} />}
      {/* The deck gives this panel its natural height when it can. Where it
          cannot (a short screen, a long localized reason), the actions hold
          the deck's bottom edge on its own tone and the notes above scroll
          under them, so the primary action never falls below the fold. */}
      <div
        data-export-actions
        className="sticky bottom-0 z-[1] grid gap-2 bg-[oklch(0.085_0.006_255)]"
      >
        {/* The option shapes the primary action, so it holds the deck's
            bottom edge with it and its hint never scrolls under it. */}
        {props.onHdrExportChange && (
          <div data-export-hdr className="grid gap-0.5">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-0.5 text-[0.82rem] font-medium text-lf-on-photo-ink has-disabled:cursor-not-allowed has-disabled:text-lf-on-photo-ink/44">
              <Checkbox
                checked={hdrExport}
                onCheckedChange={(value) =>
                  props.onHdrExportChange?.(value === true)
                }
                disabled={props.hdrExportDisabled}
                aria-describedby={hdrExport ? hdrHintId : undefined}
                className={clsxm('size-[22px]', CHECKBOX_CHROME)}
              />
              {t('raw.export.hdr.label')}
            </label>
            {hdrExport && (
              <HdrPreviewControl
                density="touch"
                hasImage={props.hasImage === true}
                availability={props.hdrPreview}
                onSelect={props.onHdrPreviewChange}
                hintId={hdrHintId}
                hintClassName="m-0 px-0.5 text-[0.72rem] leading-snug text-lf-on-photo-ink/72"
              />
            )}
          </div>
        )}
        <m.button
          type="button"
          disabled={!props.canExport || props.isProcessing}
          aria-busy={runningKind === 'full' || undefined}
          whileTap={
            !props.canExport || props.isProcessing ? undefined : { y: 0.5 }
          }
          transition={PANEL_TRANSITION}
          onClick={() => {
            setStartedKind('full')
            props.onExport()
          }}
          className={clsxm(
            'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md border border-lf-green-deep/40 bg-lf-green px-3 text-sm font-semibold text-lf-on-surface transition-colors hover:bg-lf-green-hover disabled:cursor-not-allowed disabled:border-lf-on-photo-bord-soft disabled:bg-lf-on-photo-bg disabled:text-lf-on-photo-ink/35',
            runningKind === 'full' && RUNNING_BUTTON_CLASS,
          )}
        >
          {runningKind === 'full' ? (
            <BusySpinner />
          ) : (
            <Download aria-hidden="true" className="size-4 shrink-0" />
          )}
          {t('raw.export.run')}
          {runningKind === 'full' && (
            <ExportProgressHairline percent={percent ?? 0} />
          )}
        </m.button>
        <m.button
          type="button"
          disabled={previewExportDisabled}
          aria-busy={runningKind === 'hq' || undefined}
          aria-describedby={
            showPreviewUnavailableReason ? previewReasonId : undefined
          }
          whileTap={previewExportDisabled ? undefined : { y: 0.5 }}
          transition={PANEL_TRANSITION}
          onClick={() => {
            setStartedKind('hq')
            void props.onPreviewExport?.()
          }}
          className={clsxm(
            'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-lf-on-photo-bord-soft bg-lf-on-photo-bg px-3 text-[0.8rem] font-semibold text-lf-on-photo-ink transition-colors enabled:hover:bg-[oklch(0.96_0.006_255/0.08)] disabled:cursor-not-allowed disabled:bg-lf-on-photo-bg/60 disabled:text-lf-on-photo-ink/35',
            runningKind === 'hq' && RUNNING_BUTTON_CLASS,
          )}
        >
          {runningKind === 'hq' ? (
            <BusySpinner />
          ) : (
            <Download aria-hidden="true" className="size-4 shrink-0" />
          )}
          {t('raw.export.runPreview')}
          {runningKind === 'hq' && (
            <ExportProgressHairline percent={percent ?? 0} />
          )}
        </m.button>
        {showPreviewUnavailableReason && (
          <p
            id={previewReasonId}
            className="m-0 px-0.5 text-[0.72rem] leading-snug text-lf-on-photo-ink/72"
          >
            {previewUnavailableReason}
          </p>
        )}
      </div>
    </m.div>
  )

  return (
    <section
      aria-labelledby={titleId}
      data-mobile-export-panel
      className="grid gap-1.5"
    >
      <div className="-mt-2 flex min-h-11 items-center justify-between gap-2">
        <h2
          id={titleId}
          className="m-0 min-w-0 truncate pl-0.5 text-[0.88rem] font-semibold text-lf-on-photo-ink"
        >
          {title}
          {isExporting && percent !== null && (
            <span className="ml-1.5 font-medium text-lf-on-photo-ink/80 tabular-nums">
              {percent}%
            </span>
          )}
        </h2>
        {props.onClose && (
          <m.button
            type="button"
            aria-label={t('raw.mobile.export.close')}
            data-mobile-export-close
            whileTap={{ y: 0.5 }}
            transition={TAP_SPRING}
            onClick={props.onClose}
            className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-lf-on-photo-ink/72 transition-colors hover:bg-[oklch(0.96_0.006_255/0.06)] hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-lf-green/80 active:bg-[oklch(0.96_0.006_255/0.1)]"
          >
            <X aria-hidden="true" className="size-[18px]" />
          </m.button>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {body}
      </AnimatePresence>
    </section>
  )
}
