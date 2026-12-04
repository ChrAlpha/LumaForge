import {
  AlertTriangle,
  Check,
  Download,
  HardDriveDownload,
  LoaderCircle,
} from 'lucide-react'
import type { Ref } from 'react'
import { useId, useLayoutEffect, useRef } from 'react'

import { clsxm } from '~/lib/cn'
import type { MessageKey, Translate } from '~/lib/i18n'
import { useI18n } from '~/lib/i18n'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import type { CardWriteView, LookCompileView } from '../../hooks/useLookCompile'
import { useLookCompile } from '../../hooks/useLookCompile'
import type { LookPageState } from '../../services/look/active-look'
import type {
  CompileReportFacts,
  PageCompileTarget,
} from '../../services/look/compile-facts'
import {
  CAMERA_RAW_GRIDS,
  COMPILE_TARGET_COPY,
  COMPILE_VERDICT_COPY,
  compileRefusalCopy,
  compileReportFacts,
  PAGE_COMPILE_TARGETS,
} from '../../services/look/compile-facts'
import type { CardWriteOutcome } from '../../services/look/compile-look'
import type { RawToolCommands } from '../RawWorkflowContext'
import { handLostFocusTo } from './focus-handoff'
import { sentences } from './live-sentences'
import type { LookSectionDensity, LookSectionPaint } from './look-section-paint'
import { LOOK_SECTION_ACTION, LOOK_SECTION_PAINT } from './look-section-paint'
import {
  SEGMENTED_FOCUS_RING,
  SEGMENTED_ITEM_TEXT,
  SEGMENTED_THUMB_BG,
  SEGMENTED_TRACK,
} from './segmented-chrome'

// Lab Green marks the one committed step: taking a file the target
// reproduces exactly or closely.
const greenAction =
  'bg-lf-green text-lf-surface enabled:hover:bg-lf-green-hover'

/** Where a compile stands, as the section draws it and hands focus through it. */
type Step =
  | 'idle'
  | 'running'
  | 'compiled'
  | 'confirming'
  | 'refused'
  | 'unavailable'
  | 'failed'

function stepOf(compile: LookCompileView): Step {
  const { run } = compile
  if (!run) return 'idle'
  if (run.status !== 'done') return run.status
  if (run.outcome.kind === 'compiled')
    return compile.confirming ? 'confirming' : 'compiled'
  return run.outcome.kind
}

function reportFactsOf(compile: LookCompileView): CompileReportFacts | null {
  const { run } = compile
  if (run?.status !== 'done' || run.outcome.kind === 'unavailable') return null
  return (
    run.outcome.report &&
    compileReportFacts(run.outcome.report, run.outcome.order)
  )
}

/** What the section's one live region says for a step: read once, when it lands. */
function announcement(
  t: Translate,
  compile: LookCompileView,
  step: Step,
  facts: CompileReportFacts | null,
): string {
  const { run } = compile
  const verdict = facts && [
    t(COMPILE_VERDICT_COPY[facts.verdict]),
    facts.p50 &&
      facts.p95 &&
      t('raw.look.compile.stats', { p50: facts.p50, p95: facts.p95 }),
    facts.model && t(facts.model),
    ...facts.notes.map((note) => t(note.key, note.values)),
  ]
  switch (step) {
    case 'idle':
      return ''
    case 'running':
      return t('raw.look.compile.running')
    case 'compiled':
      return sentences(
        t,
        compile.card ? cardWriteCopy(t, compile.card) : (verdict ?? []),
      )
    case 'confirming':
      return t(
        compile.confirming === 'card'
          ? 'raw.look.compile.confirmApproximateCard'
          : 'raw.look.compile.confirmApproximate',
        { p95: facts?.p95 ?? '' },
      )
    case 'failed':
      return run?.status === 'failed'
        ? t('raw.look.compile.failed', { message: run.message })
        : ''
    case 'refused':
    case 'unavailable': {
      const refusal =
        run?.status === 'done' && run.outcome.kind !== 'compiled'
          ? t(compileRefusalCopy(run.outcome))
          : ''
      return sentences(t, [...(verdict ?? []), refusal])
    }
  }
}

const CARD_REFUSAL_COPY: Record<
  Extract<CardWriteOutcome, { kind: 'refused' }>['reason'],
  MessageKey
> = {
  library: 'raw.look.compile.card.refused.library',
  folder: 'raw.look.compile.card.refused.folder',
  'read-back': 'raw.look.compile.card.refused.readBack',
}

/** What a write to a card says: under way, or what it came to; nothing for a dismissed picker. */
function cardWriteCopy(t: Translate, card: CardWriteView): string[] {
  if (card.status === 'writing') return [t('raw.look.compile.card.writing')]
  const { outcome } = card
  switch (outcome.kind) {
    case 'cancelled':
      return []
    case 'written':
      return [
        t(
          outcome.written
            ? 'raw.look.compile.card.written'
            : 'raw.look.compile.card.present',
          { filename: outcome.filename },
        ),
        !outcome.dcim && t('raw.look.compile.card.noDcim'),
      ].filter((line): line is string => typeof line === 'string')
    case 'refused':
      return [
        outcome.reason === 'read-back'
          ? t(CARD_REFUSAL_COPY[outcome.reason], {
              filename: outcome.filename,
            })
          : t(CARD_REFUSAL_COPY[outcome.reason]),
      ]
    case 'failed':
      return [t('raw.look.compile.card.failed', { message: outcome.message })]
  }
}

/**
 * A look page's Compile section: a kept look compiled for a camera or
 * Camera Raw at the page's strength. The verdict, the pipeline's p50 and
 * p95 and its model's validation show before any download; an approximate
 * file needs a confirmation, and a refused one is never made. Each step
 * swaps the controls it offers, so focus the swap lost goes to the control
 * that stands for the step, and one live region says what the step is.
 */
export function LookCompileSection({
  page,
  library,
  disabled,
  commands,
  density,
  headingLevel,
}: {
  page: LookPageState
  /** Where the look library stands: only a look it keeps compiles. */
  library: LookLibraryView['status']
  /** Looks cannot change now (an export runs or holds the preview). */
  disabled: boolean
  commands: Pick<
    RawToolCommands,
    'onLookCompile' | 'onCompiledTake' | 'onCompiledCardWrite'
  >
  density: LookSectionDensity
  /** The section's place in the surface's outline: under the card or the sheet's title. */
  headingLevel: 3 | 4
}) {
  const { t } = useI18n()
  const titleId = useId()
  const paint = LOOK_SECTION_PAINT[density]
  const compile = useLookCompile(page, commands)
  const step = stepOf(compile)
  const facts = reportFactsOf(compile)
  const running = step === 'running'
  const Heading = headingLevel === 4 ? 'h4' : 'h3'

  const compileRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const downloadRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLButtonElement>(null)
  const targetRefs = useRef(new Map<PageCompileTarget, HTMLButtonElement>())
  const { target } = compile
  // Only a step's own swap loses focus: the section mounting finds focus
  // wherever the page left it (a tap in Safari leaves it on the body) and
  // takes none.
  const handedStep = useRef(step)
  const resultRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (handedStep.current === step) return
    handedStep.current = step
    handLostFocusTo(
      step === 'running'
        ? cancelRef.current
        : step === 'compiled'
          ? downloadRef.current
          : step === 'confirming'
            ? confirmRef.current
            : step === 'refused'
              ? // Another target is the next thing to try.
                targetRefs.current.get(target)
              : compileRef.current,
    )
    // A result lands under the controls; on a phone that can be below the
    // fold, so it comes into view where focus goes.
    resultRef.current?.scrollIntoView({ block: 'nearest' })
  }, [step, target])
  // A write disables its button, which loses focus; the button takes it
  // back once the write ends, unless the user has moved on.
  const cardStatus = compile.card?.status
  useLayoutEffect(() => {
    if (cardStatus === 'done') handLostFocusTo(cardRef.current)
  }, [cardStatus])

  const segment = (active: boolean) =>
    clsxm(
      'inline-flex min-w-0 items-center justify-center rounded-[6px] px-1.5 transition-colors duration-150',
      paint.segment,
      SEGMENTED_ITEM_TEXT,
      SEGMENTED_FOCUS_RING,
      'disabled:pointer-events-none disabled:opacity-45',
      active && `${SEGMENTED_THUMB_BG} font-semibold ${paint.segmentActive}`,
    )

  return (
    <section
      aria-labelledby={titleId}
      data-raw-look-compile={
        step === 'confirming'
          ? 'compiled'
          : step === 'unavailable'
            ? 'refused'
            : step
      }
      className="grid gap-2"
    >
      <Heading id={titleId} className={clsxm('m-0', paint.title)}>
        {t('raw.look.compile.title')}
      </Heading>
      {page.standing !== 'kept' ? (
        <p className={clsxm('m-0', paint.text)}>
          {t(
            library === 'unavailable' || library === 'needs-newer'
              ? 'raw.look.compile.needsLibrary'
              : 'raw.look.compile.keepFirst',
          )}
        </p>
      ) : (
        <>
          <p className={clsxm('m-0', paint.text)}>
            {t('raw.look.compile.hint', {
              strength: Math.round(compile.intensity * 100),
            })}
          </p>
          <fieldset
            disabled={disabled || running}
            className="m-0 grid min-w-0 gap-1.5 border-0 p-0"
          >
            <div
              role="group"
              aria-label={t('raw.look.compile.targetLabel')}
              className={clsxm('grid grid-cols-2 gap-0.5', SEGMENTED_TRACK)}
            >
              {PAGE_COMPILE_TARGETS.map((option) => (
                <button
                  key={option}
                  ref={(element) => {
                    if (element) targetRefs.current.set(option, element)
                    else targetRefs.current.delete(option)
                  }}
                  type="button"
                  aria-pressed={target === option}
                  data-compile-target={option}
                  onClick={() => compile.setTarget(option)}
                  className={segment(target === option)}
                >
                  <span className="truncate">
                    {t(COMPILE_TARGET_COPY[option])}
                  </span>
                </button>
              ))}
            </div>
            {target === 'adobe-rgbtable-xmp' && (
              <div
                role="group"
                aria-label={t('raw.look.compile.gridLabel')}
                className={clsxm(
                  'grid w-fit grid-cols-2 gap-0.5',
                  SEGMENTED_TRACK,
                )}
              >
                {CAMERA_RAW_GRIDS.map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={compile.grid === size}
                    data-compile-grid={size}
                    onClick={() => compile.setGrid(size)}
                    className={segment(compile.grid === size)}
                  >
                    {t('raw.look.compile.grid', { size })}
                  </button>
                ))}
              </div>
            )}
          </fieldset>
          {/* The one live region: mounted with the section, so each step's
              words are announced as they change. */}
          <p role="status" className="sr-only" data-raw-look-compile-status>
            {announcement(t, compile, step, facts)}
          </p>
          <CompileResult
            compile={compile}
            step={step}
            facts={facts}
            disabled={disabled}
            paint={paint}
            refs={{
              compile: compileRef,
              cancel: cancelRef,
              download: downloadRef,
              confirm: confirmRef,
              card: cardRef,
              result: resultRef,
            }}
          />
        </>
      )}
    </section>
  )
}

function CompileResult({
  compile,
  step,
  facts,
  disabled,
  paint,
  refs,
}: {
  compile: LookCompileView
  step: Step
  facts: CompileReportFacts | null
  disabled: boolean
  paint: LookSectionPaint
  refs: Record<
    'compile' | 'cancel' | 'download' | 'confirm' | 'card',
    Ref<HTMLButtonElement>
  > & { result: Ref<HTMLDivElement> }
}) {
  const { t } = useI18n()
  const { run } = compile

  if (step === 'running')
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={clsxm('inline-flex items-center gap-1.5', paint.text)}>
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
          {t('raw.look.compile.running')}
        </span>
        <button
          ref={refs.cancel}
          type="button"
          data-raw-look-compile-action="cancel"
          onClick={compile.cancel}
          className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
        >
          {t('raw.look.compile.cancel')}
        </button>
      </div>
    )

  // Compile again: before any run, after a failure, or after the library
  // could not answer.
  const compileButton = (
    <button
      ref={refs.compile}
      type="button"
      data-raw-look-compile-action="compile"
      disabled={disabled}
      onClick={compile.compile}
      className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet, 'w-fit')}
    >
      {t('raw.look.compile.run')}
    </button>
  )

  if (run?.status !== 'done') {
    return (
      <>
        {run?.status === 'failed' && (
          <p className={clsxm('m-0', paint.text)}>
            {t('raw.look.compile.failed', { message: run.message })}
          </p>
        )}
        {compileButton}
      </>
    )
  }

  const { outcome } = run
  const cardLines = compile.card ? cardWriteCopy(t, compile.card) : []
  return (
    <div ref={refs.result} className="grid gap-1.5">
      {facts && (
        <p
          className={clsxm(
            'm-0 flex flex-wrap items-center gap-x-2 gap-y-0.5',
            paint.text,
          )}
        >
          <strong
            data-compile-verdict={facts.verdict}
            className={clsxm(
              'inline-flex items-center gap-1 font-semibold',
              paint.strong,
            )}
          >
            {facts.verdict === 'exact' || facts.verdict === 'close' ? (
              <Check aria-hidden="true" className="size-3.5 text-lf-green" />
            ) : (
              <AlertTriangle aria-hidden="true" className="size-3.5" />
            )}
            {t(COMPILE_VERDICT_COPY[facts.verdict])}
          </strong>
          {facts.p50 && facts.p95 && (
            <span className="tabular-nums" data-compile-stats>
              {t('raw.look.compile.stats', { p50: facts.p50, p95: facts.p95 })}
            </span>
          )}
          {facts.model && <span>{t(facts.model)}</span>}
        </p>
      )}
      {facts?.notes.map((note) => (
        <p
          key={note.key}
          className={clsxm('m-0', paint.text)}
          data-compile-note={note.key}
        >
          {t(note.key, note.values)}
        </p>
      ))}
      {outcome.kind !== 'compiled' ? (
        <>
          <p className={clsxm('m-0', paint.text)} data-compile-refusal>
            {t(compileRefusalCopy(outcome))}
          </p>
          {outcome.kind === 'unavailable' && compileButton}
        </>
      ) : step === 'confirming' ? (
        <div className="grid gap-1.5" data-raw-look-compile-confirm>
          <p className={clsxm('m-0', paint.text)}>
            {t(
              compile.confirming === 'card'
                ? 'raw.look.compile.confirmApproximateCard'
                : 'raw.look.compile.confirmApproximate',
              { p95: facts?.p95 ?? '' },
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              ref={refs.confirm}
              type="button"
              data-raw-look-compile-action="confirm"
              disabled={disabled}
              onClick={compile.confirm}
              className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
            >
              {compile.confirming === 'card' ? (
                <HardDriveDownload aria-hidden="true" />
              ) : (
                <Download aria-hidden="true" />
              )}
              {t(
                compile.confirming === 'card'
                  ? 'raw.look.compile.confirmCard'
                  : 'raw.look.compile.confirm',
              )}
            </button>
            <button
              type="button"
              data-raw-look-compile-action="dismiss"
              onClick={compile.dismissConfirm}
              className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
            >
              {t('raw.look.compile.dismiss')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            <button
              ref={refs.download}
              type="button"
              data-raw-look-compile-action="download"
              disabled={disabled}
              onClick={compile.take}
              className={clsxm(
                LOOK_SECTION_ACTION,
                paint.action,
                'w-fit',
                outcome.report.verdict === 'approximate'
                  ? paint.quiet
                  : greenAction,
              )}
            >
              <Download aria-hidden="true" />
              {outcome.report.verdict === 'approximate'
                ? t('raw.look.compile.downloadApproximate', {
                    filename: outcome.artifact.filename,
                  })
                : t('raw.look.compile.download', {
                    filename: outcome.artifact.filename,
                  })}
            </button>
            {compile.cardWritable && (
              <button
                ref={refs.card}
                type="button"
                data-raw-look-compile-action="card"
                disabled={disabled || compile.card?.status === 'writing'}
                onClick={compile.writeToCard}
                className={clsxm(
                  LOOK_SECTION_ACTION,
                  paint.action,
                  paint.quiet,
                  'w-fit',
                )}
              >
                <HardDriveDownload aria-hidden="true" />
                {t('raw.look.compile.card.write')}
              </button>
            )}
          </div>
          {compile.card && cardLines.length > 0 && (
            <p
              className={clsxm(
                'm-0 inline-flex flex-wrap items-center gap-x-1.5',
                paint.text,
              )}
              data-raw-look-compile-card={
                compile.card.status === 'writing'
                  ? 'writing'
                  : compile.card.outcome.kind === 'refused'
                    ? compile.card.outcome.reason
                    : compile.card.outcome.kind
              }
            >
              {compile.card.status === 'writing' && (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
              )}
              {sentences(t, cardLines)}
            </p>
          )}
          {outcome.artifact.delivery === 'camera-raw-profiles' && (
            <p
              className={clsxm('m-0', paint.text)}
              data-raw-look-compile-install
            >
              {t('raw.look.compile.cameraRawInstall')}
            </p>
          )}
        </>
      )}
    </div>
  )
}
