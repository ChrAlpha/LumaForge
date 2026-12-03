import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { Copy, Download, Trash2, X } from 'lucide-react'
import { memo } from 'react'

import { Button } from '~/components/ui/button'
import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import type {
  LookContractState,
  LookPageState,
} from '../../../services/look/active-look'
import { LOOK_STANDING_COPY } from '../../../services/look/active-look'
import type { LookPageFact } from '../../../services/look/look-page-facts'
import { lookPageFacts } from '../../../services/look/look-page-facts'
import type { PreviewLookReason } from '../../../services/surface/raw-reason'
import { useLookSettlingValue } from '../../../state/look-settling.atoms'
import type { LookStage } from '../../ReferenceRenderContext'
import { LUTProfileStatus } from '../lut/LUTProfileStatus'

/** One fact of the look page: a term and its value, which never wraps. */
function FactRow({ fact }: { fact: LookPageFact }) {
  const { t } = useI18n()
  const value = typeof fact.value === 'string' ? fact.value : t(fact.value.key)
  return (
    <>
      <dt className="text-lf-on-surface/55">{t(fact.term)}</dt>
      <dd
        className={clsxm(
          'm-0 flex min-w-0 items-center gap-1.5 text-lf-on-surface/85',
          fact.mono && 'font-mono',
          typeof fact.value !== 'string' && 'text-lf-on-surface/60',
        )}
        data-raw-look-fact={fact.id}
      >
        <span className="min-w-0 truncate" title={fact.title}>
          {value}
        </span>
        {fact.copy && (
          <button
            type="button"
            className="inline-grid size-5 shrink-0 place-items-center rounded text-lf-on-surface/55 hover:text-lf-on-surface focus-visible:outline-2 focus-visible:outline-lf-green [&_svg]:size-3"
            aria-label={t('raw.look.copyIdentity')}
            title={t('raw.look.copyIdentity')}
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
 * The look page on the desktop rail: the active look, where it stands
 * against the library, its source and identity, its contract and
 * renditions, and what can be done with it.
 */
export const LookPage = memo(
  ({
    page,
    stage,
    lookContract,
    previewLookReason,
    disabled,
    canKeep,
    onContractTry,
    onKeep,
    onExport,
    onRemove,
    onClear,
  }: {
    page: LookPageState | null
    /** What a look draws on, which the page names without a look. */
    stage: LookStage
    lookContract: LookContractState | null
    previewLookReason: PreviewLookReason | null
    /** Looks cannot change now (an export runs or holds the preview). */
    disabled: boolean
    /** Keep can store the look: it resolves, is not kept, and the library is open. */
    canKeep: boolean
    onContractTry: (profile: LUTColorProfile) => void
    onKeep: () => void
    onExport: (lookSha256: string) => void
    onRemove: (lookSha256: string) => void
    onClear: () => void
  }) => {
    const { t } = useI18n()
    // Keep stores what the page shows: it waits while a recipe edit resolves.
    const settling = useLookSettlingValue()

    if (!page) {
      return (
        <p
          className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72"
          data-raw-look-page="empty"
        >
          {stage === 'photo'
            ? t('raw.look.emptyWithPhoto')
            : stage === 'scene'
              ? t('raw.look.emptyScene')
              : t('raw.look.emptyNoScene')}
        </p>
      )
    }

    const kept = page.standing === 'kept'
    return (
      <div className="grid gap-3" data-raw-look-page={page.standing}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <strong
            className="min-w-0 truncate text-sm leading-tight text-lf-on-surface"
            title={page.title}
          >
            {page.title}
          </strong>
          <span
            data-raw-look-standing={page.standing}
            className={
              kept
                ? 'shrink-0 rounded-full bg-lf-green/14 px-2 py-0.5 text-[0.68rem] font-semibold text-lf-green'
                : 'shrink-0 rounded-full bg-[oklch(from_var(--color-lf-on-surface)_l_c_h_/_0.07)] px-2 py-0.5 text-[0.68rem] font-semibold text-lf-on-surface/72'
            }
          >
            {t(LOOK_STANDING_COPY[page.standing])}
          </span>
        </div>

        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[0.72rem] leading-snug">
          {lookPageFacts(page).map((fact) => (
            <FactRow key={fact.id} fact={fact} />
          ))}
        </dl>

        {/* A held look takes no contract: the fieldset disables every
            control of the contract rail at once. */}
        <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
          <LUTProfileStatus
            key={lookContract?.sourceKey ?? page.title}
            lookContract={lookContract}
            previewLookReason={previewLookReason}
            disabled={disabled}
            onSelect={onContractTry}
          />
        </fieldset>

        {disabled && (
          <p
            className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72"
            role="status"
          >
            {t('raw.look.held')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 [&_button]:gap-1.5 [&_svg]:size-3.5">
          {canKeep && (
            <Button
              size="sm"
              data-raw-look-action="keep"
              disabled={disabled || settling !== null}
              onClick={onKeep}
            >
              {page.standing === 'changed'
                ? t('raw.look.keepChanged')
                : t('raw.look.keep')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            data-raw-look-action="export"
            disabled={disabled || !kept}
            title={kept ? undefined : t('raw.look.exportNeedsKeep')}
            onClick={() => page.libraryId && onExport(page.libraryId)}
          >
            <Download aria-hidden="true" />
            {t('raw.look.export')}
          </Button>
          {page.libraryId && (
            <Button
              size="sm"
              variant="ghost"
              data-raw-look-action="remove"
              disabled={disabled}
              onClick={() => onRemove(page.libraryId!)}
            >
              <Trash2 aria-hidden="true" />
              {t('raw.look.remove')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            data-raw-look-action="clear"
            disabled={disabled}
            onClick={onClear}
          >
            <X aria-hidden="true" />
            {t('raw.look.clear')}
          </Button>
        </div>
      </div>
    )
  },
)
