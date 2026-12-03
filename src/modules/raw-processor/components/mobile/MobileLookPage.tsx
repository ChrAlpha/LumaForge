import { AlertTriangle, Check, Copy, Download, Trash2, X } from 'lucide-react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import { useLutContractSummary } from '../../hooks/useLutContractSummary'
import {
  canKeepLook,
  LOOK_STANDING_COPY,
} from '../../services/look/active-look'
import type { LookPageFact } from '../../services/look/look-page-facts'
import { lookPageFacts } from '../../services/look/look-page-facts'
import { formatLUTContractOutput } from '../../services/look/lut-contract-labels'
import { previewLookReasonMessageKey } from '../../services/surface/raw-reason'
import { useLookSettlingValue } from '../../state/look-settling.atoms'
import { LookCompileSection } from '../shared/LookCompileSection'
import { LookVerifySection } from '../shared/LookVerifySection'
import type { MobileLookControls } from './MobileLookDeck'

const actionClass =
  'inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-[0.82rem] font-semibold transition-[background-color,color,translate] duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4'
const quietActionClass = clsxm(
  actionClass,
  'bg-[oklch(0.96_0.006_255/0.05)] text-lf-on-photo-ink/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.08)] enabled:hover:text-lf-on-photo-ink',
)

function FactRow({ fact }: { fact: LookPageFact }) {
  const { t } = useI18n()
  const value = typeof fact.value === 'string' ? fact.value : t(fact.value.key)
  return (
    <>
      <dt className="text-lf-on-photo-ink/55">{t(fact.term)}</dt>
      <dd
        className={clsxm(
          'm-0 flex min-w-0 items-center gap-1 text-lf-on-photo-ink/88',
          fact.mono && 'font-mono',
          typeof fact.value !== 'string' && 'text-lf-on-photo-ink/62',
        )}
        data-raw-look-fact={fact.id}
      >
        <span className="min-w-0 truncate" title={fact.title}>
          {value}
        </span>
        {fact.copy && (
          <button
            type="button"
            className="-my-3 grid size-11 shrink-0 place-items-center rounded-md text-lf-on-photo-ink/55 transition-colors hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 [&_svg]:size-3.5"
            aria-label={t('raw.look.copyIdentity')}
            onClick={() => void navigator.clipboard?.writeText(fact.copy!)}
          >
            <Copy aria-hidden="true" />
          </button>
        )}
      </dd>
    </>
  )
}

/**
 * The applied look's page in the Looks sheet: where it stands against the
 * library, where it comes from, its identity, renditions and contract, and
 * what can be done with it. A contract is changed in the deck, where the
 * photo stays in view.
 */
export function MobileLookPage({
  look,
  onChangeContract,
  onEditRecipe,
}: {
  look: MobileLookControls
  /** Close the sheet and open the deck's contract view. */
  onChangeContract: () => void
  /** Close the sheet and open the deck's recipe view. */
  onEditRecipe: () => void
}) {
  const { t } = useI18n()
  // Keep stores what the page shows: it waits while a recipe edit resolves.
  const settling = useLookSettlingValue()
  const { contractView } = useLutContractSummary(look.lookContract)
  const { page, disabled } = look
  if (!page) return null

  const kept = page.standing === 'kept'
  const canKeep = canKeepLook(page, look.library.status === 'ready')
  const fixed = look.lookContract?.fixed ?? false
  const reason = look.previewLookReason ?? null
  const confirmed = contractView.status === 'confirmed' && !reason

  return (
    <div
      className="grid content-start gap-4"
      data-mobile-look-page={page.standing}
    >
      <span
        data-raw-look-standing={page.standing}
        className={clsxm(
          'justify-self-start rounded-full px-2.5 py-1 text-[0.72rem] font-semibold',
          kept
            ? 'bg-lf-green/14 text-lf-green'
            : 'bg-[oklch(0.96_0.006_255/0.07)] text-lf-on-photo-ink/72',
        )}
      >
        {t(LOOK_STANDING_COPY[page.standing])}
      </span>

      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[0.8rem] leading-snug">
        {lookPageFacts(page).map((fact) => (
          <FactRow key={fact.id} fact={fact} />
        ))}
      </dl>

      <div
        className="grid gap-2 border-t border-lf-on-photo-bord-soft pt-3"
        data-mobile-look-page-contract={confirmed ? 'confirmed' : 'open'}
      >
        <p
          className={clsxm(
            'm-0 flex min-w-0 items-center gap-1.5 text-[0.8rem] leading-snug',
            confirmed ? 'text-lf-on-photo-ink/72' : 'text-lf-amber-soft',
          )}
        >
          {confirmed ? (
            <Check aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span className="min-w-0">
            {contractView.status === 'confirmed' && !reason
              ? `${contractView.profile.label} → ${formatLUTContractOutput(contractView.output)}`
              : reason
                ? t(previewLookReasonMessageKey(reason))
                : t('raw.mobile.look.chooseContract')}
          </span>
        </p>
        {page.format === 'recipe' && (
          <button
            type="button"
            data-raw-look-action="edit-recipe"
            disabled={disabled}
            onClick={onEditRecipe}
            className={clsxm(quietActionClass, 'justify-self-start')}
          >
            {t('raw.mobile.look.editRecipe')}
          </button>
        )}
        {!fixed && (
          <button
            type="button"
            data-raw-look-action="contract"
            disabled={disabled}
            onClick={onChangeContract}
            className={clsxm(quietActionClass, 'justify-self-start')}
          >
            {confirmed
              ? t('raw.lutContract.change')
              : t('raw.mobile.lut.chooseContract')}
          </button>
        )}
      </div>

      {disabled && (
        <p
          className="m-0 text-[0.78rem] leading-relaxed text-lf-on-photo-ink/72"
          role="status"
        >
          {t('raw.look.held')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canKeep && (
          <button
            type="button"
            data-raw-look-action="keep"
            disabled={disabled || settling !== null}
            onClick={look.onLookKeep}
            className={clsxm(
              actionClass,
              'bg-lf-green text-lf-surface enabled:hover:bg-lf-green-hover',
            )}
          >
            {page.standing === 'changed'
              ? t('raw.look.keepChanged')
              : t('raw.look.keep')}
          </button>
        )}
        {kept && page.libraryId && (
          <button
            type="button"
            data-raw-look-action="export"
            disabled={disabled}
            onClick={() => look.onLookExport(page.libraryId!)}
            className={quietActionClass}
          >
            <Download aria-hidden="true" />
            {t('raw.look.export')}
          </button>
        )}
        {page.libraryId && (
          <button
            type="button"
            data-raw-look-action="remove"
            disabled={disabled}
            onClick={() => look.onLookRemove(page.libraryId!)}
            className={quietActionClass}
          >
            <Trash2 aria-hidden="true" />
            {t('raw.look.remove')}
          </button>
        )}
        <button
          type="button"
          data-raw-look-action="clear"
          disabled={disabled}
          onClick={look.onLookClear}
          className={quietActionClass}
        >
          <X aria-hidden="true" />
          {t('raw.look.clear')}
        </button>
      </div>
      <LookCompileSection
        page={page}
        library={look.library.status}
        disabled={disabled}
        commands={look}
        density="touch"
        headingLevel={3}
      />
      <LookVerifySection
        page={page}
        disabled={disabled}
        commands={look}
        density="touch"
        headingLevel={3}
      />
    </div>
  )
}
