import { AlertTriangle, Check, FileSearch, LoaderCircle } from 'lucide-react'
import type { Ref } from 'react'
import { useId, useLayoutEffect, useRef } from 'react'

import { clsxm } from '~/lib/cn'
import type { Translate } from '~/lib/i18n'
import { useI18n } from '~/lib/i18n'
import type { LookVerification } from '~/lib/looks/look-compile'

import type { LookVerifyView } from '../../hooks/useLookVerify'
import { useLookVerify } from '../../hooks/useLookVerify'
import type { LookPageState } from '../../services/look/active-look'
import type { ReportFacts } from '../../services/look/compile-facts'
import {
  COMPILE_TARGET_COPY,
  COMPILE_VERDICT_COPY,
  reportFacts,
} from '../../services/look/compile-facts'
import {
  VERIFY_STATUS_COPY,
  VERIFY_TARGET_NAME,
  verifyRefusalCopy,
} from '../../services/look/verify-facts'
import type { RawToolCommands } from '../RawWorkflowContext'
import { handLostFocusTo } from './focus-handoff'
import { sentences } from './live-sentences'
import type { LookSectionDensity, LookSectionPaint } from './look-section-paint'
import { LOOK_SECTION_ACTION, LOOK_SECTION_PAINT } from './look-section-paint'

/** Where a verification stands, as the section draws it and hands focus through it. */
type Step = 'idle' | 'running' | 'verified' | 'refused' | 'failed'

function stepOf({ run }: LookVerifyView): Step {
  if (!run) return 'idle'
  if (run.status !== 'done') return run.status
  return run.outcome.kind === 'verified' ? 'verified' : 'refused'
}

/** What one measurement of the file says, in the order the section shows it. */
function verificationParts(
  t: Translate,
  verification: LookVerification,
): { readonly lead: string[]; readonly facts: ReportFacts } {
  const facts = reportFacts(verification.report)
  const { recorded, comparison } = verification
  if (!recorded || !comparison)
    return { lead: [t('raw.look.verify.fresh')], facts }
  const status = VERIFY_STATUS_COPY[comparison.status]
  return {
    lead: [
      t(status.label),
      t(status.line),
      t('raw.look.verify.taken', {
        filename: recorded.filename,
        recorded: t(COMPILE_VERDICT_COPY[recorded.report.verdict]),
        measured: t(COMPILE_VERDICT_COPY[facts.verdict]),
      }),
    ],
    facts,
  }
}

function statsText(t: Translate, facts: ReportFacts) {
  return facts.p50 && facts.p95
    ? t('raw.look.compile.stats', { p50: facts.p50, p95: facts.p95 })
    : null
}

/** What the section's one live region says for a step: read once, when it lands. */
function announcement(t: Translate, verify: LookVerifyView) {
  const { run } = verify
  if (!run) return ''
  if (run.status === 'running')
    return t('raw.look.verify.running', { filename: run.order.file.name })
  if (run.status === 'failed')
    return t('raw.look.verify.failed', { message: run.message })
  const { outcome } = run
  if (outcome.kind !== 'verified') return refusalText(t, outcome)
  return sentences(t, [
    t('raw.look.verify.file', {
      filename: run.order.file.name,
      target: t(COMPILE_TARGET_COPY[outcome.targetId]),
    }),
    ...outcome.verifications.flatMap((verification) => {
      const { lead, facts } = verificationParts(t, verification)
      return [
        ...lead,
        verification.comparison ? null : t(COMPILE_VERDICT_COPY[facts.verdict]),
        statsText(t, facts),
        facts.model && t(facts.model),
        verification.comparison?.status === 'mismatch' &&
          t('raw.look.verify.differs', {
            fields: verification.comparison.mismatches.join(', '),
          }),
      ]
    }),
  ])
}

function refusalText(
  t: Translate,
  outcome: Parameters<typeof verifyRefusalCopy>[0],
): string {
  const values =
    outcome.kind === 'refused'
      ? {
          target: outcome.targetId
            ? t(VERIFY_TARGET_NAME[outcome.targetId])
            : '',
          message: outcome.message,
        }
      : undefined
  return t(verifyRefusalCopy(outcome), values)
}

/**
 * A kept look page's Verify section: a LUMIX or Camera Raw file picked from
 * the device, measured against the page's look on a worker of its own. A
 * file taken from this look is compared with each report it was taken
 * under, by the CLI's reproduction rule; any other is measured afresh at
 * 100%. Nothing is stored. One live region says each step, and a step that
 * swaps the controls hands focus to the control that stands for it.
 */
export function LookVerifySection({
  page,
  disabled,
  commands,
  density,
  headingLevel,
}: {
  page: LookPageState
  /** Looks cannot change now (an export runs or holds the preview). */
  disabled: boolean
  commands: Pick<RawToolCommands, 'onLookVerify'>
  density: LookSectionDensity
  /** The section's place in the surface's outline, beside Compile. */
  headingLevel: 3 | 4
}) {
  const { t } = useI18n()
  const titleId = useId()
  const paint = LOOK_SECTION_PAINT[density]
  const verify = useLookVerify(page, commands)
  const step = stepOf(verify)
  const Heading = headingLevel === 4 ? 'h4' : 'h3'

  const inputRef = useRef<HTMLInputElement>(null)
  const pickRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // Only a step's own swap loses focus: mounting takes none.
  const handedStep = useRef(step)
  const resultRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (handedStep.current === step) return
    handedStep.current = step
    handLostFocusTo(step === 'running' ? cancelRef.current : pickRef.current)
    // An answer lands under the picker; on a phone that can be below the
    // fold, so it comes into view where focus stays.
    resultRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [step])

  if (page.standing !== 'kept') return null
  const { run } = verify

  return (
    <section
      aria-labelledby={titleId}
      data-raw-look-verify={step}
      className="grid gap-2"
    >
      <Heading id={titleId} className={clsxm('m-0', paint.title)}>
        {t('raw.look.verify.title')}
      </Heading>
      <p className={clsxm('m-0', paint.text)}>{t('raw.look.verify.hint')}</p>
      <input
        ref={inputRef}
        type="file"
        accept=".cube,.xmp"
        hidden
        data-raw-look-verify-input
        onChange={(event) => {
          const file = event.target.files?.[0]
          // The same file can be picked again after it changes on disk.
          event.target.value = ''
          if (file) verify.verify(file)
        }}
      />
      {/* The one live region: mounted with the section, so each step's
          words are announced as they change. */}
      <p role="status" className="sr-only" data-raw-look-verify-status>
        {announcement(t, verify)}
      </p>
      {run?.status === 'running' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={clsxm('inline-flex items-center gap-1.5', paint.text)}
          >
            <LoaderCircle
              aria-hidden="true"
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
            {t('raw.look.verify.running', { filename: run.order.file.name })}
          </span>
          <button
            ref={cancelRef}
            type="button"
            data-raw-look-verify-action="cancel"
            onClick={verify.cancel}
            className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
          >
            {t('raw.look.compile.cancel')}
          </button>
        </div>
      ) : (
        <button
          ref={pickRef}
          type="button"
          data-raw-look-verify-action="pick"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className={clsxm(
            LOOK_SECTION_ACTION,
            paint.action,
            paint.quiet,
            'w-fit',
          )}
        >
          <FileSearch aria-hidden="true" />
          {t('raw.look.verify.pick')}
        </button>
      )}
      <VerifyResult verify={verify} paint={paint} resultRef={resultRef} />
    </section>
  )
}

function VerifyResult({
  verify,
  paint,
  resultRef,
}: {
  verify: LookVerifyView
  paint: LookSectionPaint
  resultRef: Ref<HTMLDivElement>
}) {
  const { t } = useI18n()
  const { run } = verify
  if (!run || run.status === 'running') return null
  if (run.status === 'failed')
    return (
      <div ref={resultRef} className={paint.text}>
        {t('raw.look.verify.failed', { message: run.message })}
      </div>
    )
  const { outcome } = run
  if (outcome.kind !== 'verified')
    return (
      <div ref={resultRef} className={paint.text} data-verify-refusal>
        {refusalText(t, outcome)}
      </div>
    )
  return (
    <div ref={resultRef} className="grid gap-2.5">
      <p className={clsxm('m-0 break-words', paint.text)} data-verify-file>
        {t('raw.look.verify.file', {
          filename: run.order.file.name,
          target: t(COMPILE_TARGET_COPY[outcome.targetId]),
        })}
      </p>
      {outcome.verifications.map((verification) => (
        <VerificationRow
          key={verification.recorded?.report.report_sha256 ?? 'fresh'}
          verification={verification}
          paint={paint}
        />
      ))}
    </div>
  )
}

function VerificationRow({
  verification,
  paint,
}: {
  verification: LookVerification
  paint: LookSectionPaint
}) {
  const { t } = useI18n()
  const facts = reportFacts(verification.report)
  const { comparison, recorded } = verification
  const good = comparison
    ? comparison.status === 'match'
    : facts.verdict === 'exact' || facts.verdict === 'close'
  const mark = good ? (
    <Check aria-hidden="true" className="size-3.5 text-lf-green" />
  ) : (
    <AlertTriangle aria-hidden="true" className="size-3.5" />
  )
  const stats = statsText(t, facts)
  return (
    <div
      className="grid gap-1"
      data-verify-status={comparison?.status ?? 'fresh'}
    >
      {comparison && recorded ? (
        <>
          <p className={clsxm('m-0', paint.text)}>
            <strong
              className={clsxm(
                'inline-flex items-center gap-1 font-semibold',
                paint.strong,
              )}
            >
              {mark}
              {t(VERIFY_STATUS_COPY[comparison.status].label)}
            </strong>{' '}
            {t(VERIFY_STATUS_COPY[comparison.status].line)}
          </p>
          <p className={clsxm('m-0 break-words', paint.text)}>
            {t('raw.look.verify.taken', {
              filename: recorded.filename,
              recorded: t(COMPILE_VERDICT_COPY[recorded.report.verdict]),
              measured: t(COMPILE_VERDICT_COPY[facts.verdict]),
            })}
          </p>
        </>
      ) : (
        <p className={clsxm('m-0', paint.text)}>{t('raw.look.verify.fresh')}</p>
      )}
      <p
        className={clsxm(
          'm-0 flex flex-wrap items-center gap-x-2 gap-y-0.5',
          paint.text,
        )}
      >
        {!comparison && (
          <strong
            data-verify-verdict={facts.verdict}
            className={clsxm(
              'inline-flex items-center gap-1 font-semibold',
              paint.strong,
            )}
          >
            {mark}
            {t(COMPILE_VERDICT_COPY[facts.verdict])}
          </strong>
        )}
        {stats && <span className="tabular-nums">{stats}</span>}
        {facts.model && <span>{t(facts.model)}</span>}
      </p>
      {comparison?.status === 'mismatch' && (
        <p className={clsxm('m-0 break-words', paint.text)} data-verify-differs>
          {t('raw.look.verify.differs', {
            fields: comparison.mismatches.join(', '),
          })}
        </p>
      )}
    </div>
  )
}
