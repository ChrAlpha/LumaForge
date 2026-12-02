import { AlertTriangle, Check, Download, LoaderCircle } from 'lucide-react'
import { useId } from 'react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import { useLookCompile } from '../../hooks/useLookCompile'
import type { LookPageState } from '../../services/look/active-look'
import {
  CAMERA_RAW_GRIDS,
  COMPILE_TARGET_COPY,
  COMPILE_VERDICT_COPY,
  compileRefusalCopy,
  compileReportFacts,
  PAGE_COMPILE_TARGETS,
} from '../../services/look/compile-facts'
import type { RawToolCommands } from '../RawWorkflowContext'
import {
  SEGMENTED_FOCUS_RING,
  SEGMENTED_ITEM_TEXT,
  SEGMENTED_THUMB_BG,
  SEGMENTED_TRACK,
} from './segmented-chrome'

// The rail is pointer-dense on the desktop surface; the Looks sheet on a
// phone keeps 44px targets.
const DENSITY = {
  pointer: {
    title: 'text-[0.72rem] font-semibold text-lf-on-surface/85',
    text: 'text-[0.72rem] leading-relaxed text-lf-on-surface/72',
    strong: 'text-lf-on-surface',
    segment: 'h-8 text-[0.72rem]',
    segmentActive: 'text-lf-on-surface',
    action: 'h-8 px-2.5 text-[0.72rem]',
    quiet:
      'text-lf-on-surface/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.06)] enabled:hover:text-lf-on-surface',
  },
  touch: {
    title: 'text-[0.82rem] font-semibold text-lf-on-photo-ink/88',
    text: 'text-[0.78rem] leading-relaxed text-lf-on-photo-ink/72',
    strong: 'text-lf-on-photo-ink',
    segment: 'min-h-11 text-[0.76rem]',
    segmentActive: 'text-lf-on-photo-ink',
    action: 'min-h-11 px-3 text-[0.82rem]',
    quiet:
      'bg-[oklch(0.96_0.006_255/0.05)] text-lf-on-photo-ink/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.08)] enabled:hover:text-lf-on-photo-ink',
  },
} as const

const actionBase =
  'inline-flex items-center gap-1.5 rounded-md font-semibold transition-[background-color,color,translate] duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3.5'
// Lab Green marks the one committed step: taking a file the target
// reproduces exactly or closely.
const greenAction =
  'bg-lf-green text-lf-surface enabled:hover:bg-lf-green-hover'

/**
 * A look page's Compile section: a kept look compiled for a camera or
 * Camera Raw at the page's strength. The verdict, the pipeline's p50 and
 * p95 and its model's validation show before any download; an approximate
 * file needs a confirmation, and a refused one is never made.
 */
export function LookCompileSection({
  page,
  disabled,
  commands,
  density,
}: {
  page: LookPageState
  /** Looks cannot change now (an export runs or holds the preview). */
  disabled: boolean
  commands: Pick<RawToolCommands, 'onLookCompile' | 'onCompiledTake'>
  density: keyof typeof DENSITY
}) {
  const { t } = useI18n()
  const titleId = useId()
  const paint = DENSITY[density]
  const compile = useLookCompile(page, commands)
  const { run } = compile
  const running = run?.status === 'running'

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
      data-raw-look-compile={compileState(run)}
      className="grid gap-2"
    >
      <h3 id={titleId} className={clsxm('m-0', paint.title)}>
        {t('raw.look.compile.title')}
      </h3>
      {page.standing !== 'kept' ? (
        <p className={clsxm('m-0', paint.text)}>
          {t('raw.look.compile.keepFirst')}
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
              {PAGE_COMPILE_TARGETS.map((target) => (
                <button
                  key={target}
                  type="button"
                  aria-pressed={compile.target === target}
                  data-compile-target={target}
                  onClick={() => compile.setTarget(target)}
                  className={segment(compile.target === target)}
                >
                  <span className="truncate">
                    {t(COMPILE_TARGET_COPY[target])}
                  </span>
                </button>
              ))}
            </div>
            {compile.target === 'adobe-rgbtable-xmp' && (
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
          <CompileResult compile={compile} disabled={disabled} paint={paint} />
        </>
      )}
    </section>
  )
}

function compileState(run: ReturnType<typeof useLookCompile>['run']) {
  if (!run) return 'idle'
  if (run.status !== 'done') return run.status
  return run.outcome.kind === 'compiled' ? 'compiled' : 'refused'
}

function CompileResult({
  compile,
  disabled,
  paint,
}: {
  compile: ReturnType<typeof useLookCompile>
  disabled: boolean
  paint: (typeof DENSITY)[keyof typeof DENSITY]
}) {
  const { t } = useI18n()
  const { run } = compile

  if (run?.status === 'running')
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span
          role="status"
          className={clsxm('inline-flex items-center gap-1.5', paint.text)}
        >
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
          {t('raw.look.compile.running')}
        </span>
        <button
          type="button"
          data-raw-look-compile-action="cancel"
          onClick={compile.cancel}
          className={clsxm(actionBase, paint.action, paint.quiet)}
        >
          {t('raw.look.compile.cancel')}
        </button>
      </div>
    )

  const compileButton = (
    <button
      type="button"
      data-raw-look-compile-action="compile"
      disabled={disabled}
      onClick={compile.compile}
      className={clsxm(actionBase, paint.action, paint.quiet, 'w-fit')}
    >
      {t('raw.look.compile.run')}
    </button>
  )

  if (!run) return compileButton
  if (run.status === 'failed')
    return (
      <>
        <p className={clsxm('m-0', paint.text)} role="status">
          {t('raw.look.compile.failed', { message: run.message })}
        </p>
        {compileButton}
      </>
    )

  const { outcome } = run
  const report = outcome.kind === 'unavailable' ? null : outcome.report
  const facts = report && compileReportFacts(report)
  return (
    <div className="grid gap-1.5">
      {facts && (
        <p
          role="status"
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
      {outcome.kind === 'compiled' ? (
        compile.confirming ? (
          <div className="grid gap-1.5" data-raw-look-compile-confirm>
            <p className={clsxm('m-0', paint.text)}>
              {t('raw.look.compile.confirmApproximate', {
                p95: facts?.p95 ?? '',
              })}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-raw-look-compile-action="confirm"
                disabled={disabled}
                onClick={compile.confirm}
                className={clsxm(actionBase, paint.action, paint.quiet)}
              >
                <Download aria-hidden="true" />
                {t('raw.look.compile.confirm')}
              </button>
              <button
                type="button"
                data-raw-look-compile-action="dismiss"
                onClick={compile.dismissConfirm}
                className={clsxm(actionBase, paint.action, paint.quiet)}
              >
                {t('raw.look.compile.dismiss')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-raw-look-compile-action="download"
            disabled={disabled}
            onClick={compile.take}
            className={clsxm(
              actionBase,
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
        )
      ) : (
        <p
          role="status"
          className={clsxm('m-0', paint.text)}
          data-compile-refusal
        >
          {t(compileRefusalCopy(outcome))}
        </p>
      )}
    </div>
  )
}
