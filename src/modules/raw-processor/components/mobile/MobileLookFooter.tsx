import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleAlert,
  Pipette,
} from 'lucide-react'
import { useId } from 'react'

import { clsxm } from '~/lib/cn'
import type { MessageKey } from '~/lib/i18n'
import { useI18n } from '~/lib/i18n'

import type { LUTContractView } from '../../services/look/lut-contract'
import { formatLUTContractOutput } from '../../services/look/lut-contract-labels'
import type { PreviewLookReason } from '../../services/surface/raw-reason'
import {
  previewLookReasonContractSide,
  previewLookReasonMessageKey,
} from '../../services/surface/raw-reason'
import { useLookSettlingValue } from '../../state/look-settling.atoms'
import type { LookStage } from '../ReferenceRenderContext'

export type LookContractStep = 'input' | 'output'

const footerTextButton =
  'inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-md text-left transition-[color,translate] duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45'

/**
 * The Look deck's last row: on the left, what the applied look's colour
 * contract is (quiet once the preview draws it, amber while it needs a
 * choice or the preview leaves it out) with Keep while the library does not
 * hold the look as it stands, or a load failure with Retry; on the right,
 * the way to the user's looks and the catalogs.
 */
export function MobileLookFooter(props: {
  /** A look is applied, whether or not its contract resolves. */
  lookApplied: boolean
  /** What the look draws on, which the footer names without a look. */
  stage: LookStage
  contractView: LUTContractView
  /**
   * Why the preview does not draw the applied look; null when it does. The
   * look stays selected at its strength either way.
   */
  previewLookReason?: PreviewLookReason | null
  /**
   * The look's format fixes its contract (a Camera Raw profile, a recipe),
   * so its confirmed contract is shown, not offered.
   */
  contractFixed: boolean
  /** A tile failed to load: its title, and how to try again. */
  failure: { label: string; onRetry: () => void } | null
  /**
   * Why Strength is off for want of a look it can act on; null otherwise.
   * The id below carries it for the control.
   */
  strengthReason: MessageKey | null
  /** The disabled Strength control was pressed: say why, for a moment. */
  strengthReasonShown: boolean
  /** Id carrying the Strength control's disabled reason. */
  strengthReasonId: string
  /**
   * Keep the look as it stands; null where Keep cannot store it (no
   * resolved look, already kept, or a library that is not open).
   */
  keep: { changed: boolean; onKeep: () => void } | null
  /** Open the recipe view, for a recipe look; its contract is fixed. */
  onEditRecipe?: () => void
  disabled: boolean
  onOpenContract: (
    step: LookContractStep,
    draft?: LUTColorProfile | null,
  ) => void
  onApplyRecommendation: (profile: LUTColorProfile) => void
  onOpenLooks: () => void
}) {
  const { t } = useI18n()
  // Keep stores what the page shows: it waits while a recipe edit resolves.
  const settling = useLookSettlingValue()
  const view = props.contractView
  const reason = props.lookApplied ? (props.previewLookReason ?? null) : null
  const issue = view.status === 'unknown' ? view.issues?.join(' ') : undefined
  const reasonText =
    issue ?? (reason ? t(previewLookReasonMessageKey(reason)) : null)
  const reasonId = useId()

  const renderStatus = () => {
    if (props.failure) {
      return (
        <span
          role="status"
          data-look-footer="failure"
          className="flex min-w-0 items-center gap-1.5 text-lf-on-photo-ink/80"
        >
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {t('raw.mobile.look.loadFailed', { label: props.failure.label })}
          </span>
          <button
            type="button"
            disabled={props.disabled}
            onClick={props.failure.onRetry}
            className={clsxm(
              footerTextButton,
              'shrink-0 px-1.5 font-semibold text-lf-on-photo-ink hover:text-lf-on-photo-ink',
            )}
          >
            {t('raw.lutSource.retry')}
          </button>
        </span>
      )
    }

    // The Strength reason, shown for a moment when its control is pressed,
    // speaks over any status; the control's description carries it too.
    if (props.strengthReasonShown && props.strengthReason) {
      return (
        <span
          data-look-footer="strength"
          className="min-w-0 truncate text-lf-on-photo-ink/62"
          aria-hidden="true"
        >
          {t(props.strengthReason)}
        </span>
      )
    }

    if (!props.lookApplied) {
      return (
        <span
          data-look-footer="no-look"
          className="min-w-0 truncate text-lf-on-photo-ink/62"
        >
          {props.stage === 'photo'
            ? t('raw.mobile.look.noLook')
            : props.stage === 'scene'
              ? t('raw.mobile.look.noLookScene')
              : t('raw.mobile.look.noLookNoScene')}
        </span>
      )
    }

    // A contract the preview draws reads as confirmed. One it leaves out
    // reads as that reason, and opens the side of the contract to change.
    if (reasonText && view.status !== 'recommended') {
      const side = previewLookReasonContractSide(reason)
      const step: LookContractStep | null =
        view.status === 'unknown' || view.status === 'unsupported-output'
          ? 'input'
          : view.status === 'incomplete-output'
            ? 'output'
            : side
      if (!step) {
        return (
          <span
            role="status"
            data-look-footer="preview-reason"
            className="flex min-w-0 items-center gap-1.5 text-lf-amber-soft"
          >
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{reasonText}</span>
          </span>
        )
      }
      return (
        <button
          type="button"
          data-look-footer="preview-reason"
          data-look-contract-button
          disabled={props.disabled}
          onClick={() => props.onOpenContract(step)}
          className={clsxm(
            footerTextButton,
            'text-lf-amber-soft hover:text-lf-on-photo-ink',
          )}
        >
          <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{reasonText}</span>
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      )
    }

    if (view.status === 'confirmed') {
      const label = `${view.profile.label} → ${formatLUTContractOutput(view.output)}`
      const contract = props.onEditRecipe ? (
        <button
          type="button"
          data-mobile-look-edit-recipe
          disabled={props.disabled}
          onClick={props.onEditRecipe}
          className={clsxm(footerTextButton, 'hover:text-lf-on-photo-ink/88')}
        >
          <Pipette aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {t('raw.mobile.look.editRecipe')}
          </span>
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      ) : props.contractFixed ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{label}</span>
        </span>
      ) : (
        <button
          type="button"
          data-look-contract-button
          disabled={props.disabled}
          aria-label={t('raw.mobile.lut.editContractAria', { label })}
          onClick={() => props.onOpenContract('input')}
          className={clsxm(footerTextButton, 'hover:text-lf-on-photo-ink/88')}
        >
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{label}</span>
        </button>
      )
      return (
        <span
          data-look-footer="confirmed"
          className="flex min-w-0 items-center gap-0.5 text-lf-on-photo-ink/62"
        >
          {contract}
          {props.keep && (
            <button
              type="button"
              data-mobile-look-keep
              disabled={props.disabled || settling !== null}
              aria-label={t(
                props.keep.changed ? 'raw.look.keepChanged' : 'raw.look.keep',
              )}
              onClick={props.keep.onKeep}
              className={clsxm(
                footerTextButton,
                'shrink-0 px-1.5 font-semibold text-lf-green hover:text-lf-green-hover',
              )}
            >
              {' · '}
              {t('raw.look.keep')}
            </button>
          )}
        </span>
      )
    }

    if (view.status === 'recommended') {
      const { recommendation, completesContract } = view
      return (
        <span
          data-look-footer="recommended"
          className="flex min-w-0 items-center gap-0.5 text-lf-amber-soft"
        >
          <button
            type="button"
            data-look-contract-button
            disabled={props.disabled}
            aria-describedby={reasonText ? reasonId : undefined}
            onClick={() =>
              completesContract
                ? props.onOpenContract('input')
                : props.onOpenContract('output', recommendation)
            }
            className={clsxm(footerTextButton, 'hover:text-lf-on-photo-ink')}
          >
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              {t('raw.mobile.look.recommended', {
                label: recommendation.label,
              })}
            </span>
          </button>
          {completesContract ? (
            <button
              type="button"
              data-raw-mobile-lut="apply-contract"
              disabled={props.disabled}
              onClick={() => props.onApplyRecommendation(recommendation)}
              className={clsxm(
                footerTextButton,
                'shrink-0 px-1.5 font-semibold text-lf-amber-soft hover:text-lf-on-photo-ink',
              )}
            >
              {' · '}
              {t('raw.mobile.look.apply')}
            </button>
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
          )}
        </span>
      )
    }

    // Unknown input, a missing output, or an output this build cannot
    // deliver: the look needs its contract chosen before export.
    return (
      <button
        type="button"
        data-look-footer="needs-contract"
        data-look-contract-button
        disabled={props.disabled}
        onClick={() =>
          props.onOpenContract(
            view.status === 'incomplete-output' ? 'output' : 'input',
          )
        }
        className={clsxm(
          footerTextButton,
          'text-lf-amber-soft hover:text-lf-on-photo-ink',
        )}
      >
        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {t('raw.mobile.look.chooseContract')}
        </span>
        <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
    )
  }

  return (
    <div
      data-mobile-look-footer
      className="-my-1.5 flex min-h-11 items-center justify-between gap-2 text-[0.72rem] leading-snug"
    >
      <div className="flex min-w-0 flex-1 items-center">{renderStatus()}</div>
      {props.strengthReason && (
        <span id={props.strengthReasonId} className="sr-only">
          {t(props.strengthReason)}
        </span>
      )}
      {reasonText && view.status === 'recommended' && (
        <span id={reasonId} className="sr-only">
          {reasonText}
        </span>
      )}
      <button
        type="button"
        data-mobile-look-looks
        onClick={props.onOpenLooks}
        className={clsxm(
          footerTextButton,
          '-mr-1.5 shrink-0 px-1.5 font-semibold text-lf-on-photo-ink/72 hover:text-lf-on-photo-ink/92',
        )}
      >
        {t('raw.library.title')}
        <ChevronRight aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  )
}
