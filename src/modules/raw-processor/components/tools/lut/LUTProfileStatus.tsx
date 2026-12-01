import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { SlidersHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCallback, useId, useRef, useState } from 'react'

import { Button } from '~/components/ui/button'
import { useI18n } from '~/lib/i18n'

import { useLutContractSummary } from '../../../hooks/useLutContractSummary'
import type { LookContractState } from '../../../services/look/active-look'
import {
  formatLUTContractOutput,
  getProfileOutputLabel,
} from '../../../services/look/lut-contract-labels'
import type { PreviewLookReason } from '../../../services/surface/raw-reason'
import { previewLookReasonMessageKey } from '../../../services/surface/raw-reason'
import { LUTContractBrowser } from './LUTContractBrowser'

/** One line of the contract: its term and what the contract says for it. */
function ContractTerm({
  term,
  children,
}: {
  term: string
  children: ReactNode
}) {
  return (
    <p className="m-0 grid min-w-0 grid-cols-[4.2rem_minmax(0,1fr)] items-baseline gap-2">
      <span className="text-[0.72rem] tracking-tight text-lf-on-surface/62">
        {term}
      </span>
      <span className="min-w-0 break-words font-medium text-lf-on-surface/85">
        {children}
      </span>
    </p>
  )
}

/** A note on the colour contract, in the contract's amber. */
function ContractNote({
  children,
  ...rest
}: {
  children: ReactNode
  'data-raw-lut': string
}) {
  return (
    <p
      className="m-0 inline-flex w-full items-start gap-2 rounded-md bg-[oklch(from_var(--color-lf-amber)_l_c_h_/_0.10)] px-2.5 py-2 text-lf-body leading-relaxed text-lf-on-surface/80"
      {...rest}
    >
      {children}
    </p>
  )
}

export function LUTProfileStatus({
  lookContract,
  previewLookReason,
  disabled = false,
  onSelect,
}: {
  lookContract: LookContractState | null
  /** Why the preview does not draw this look; null when it does. */
  previewLookReason?: PreviewLookReason | null
  /** The look cannot change now; an open contract browser closes. */
  disabled?: boolean
  onSelect: (profile: LUTColorProfile) => void
}) {
  const { t } = useI18n()
  const {
    contractView: view,
    resolvedProfile: currentProfile,
    profileSuggestions,
  } = useLutContractSummary(lookContract)

  const [browserOpen, setBrowserOpen] = useState(false)
  const [browserInitialStep, setBrowserInitialStep] = useState<
    'input' | 'output'
  >('input')
  const [browserInitialDraft, setBrowserInitialDraft] =
    useState<LUTColorProfile | null>(null)

  const browserId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  // The browser sits outside the card it opens from, so a hold that
  // disables the card closes it rather than leave its rows taking input.
  if (disabled && browserOpen) setBrowserOpen(false)

  const handleClose = useCallback((options?: { restoreFocus?: boolean }) => {
    setBrowserOpen(false)
    setBrowserInitialStep('input')
    setBrowserInitialDraft(null)

    if (options?.restoreFocus) {
      queueMicrotask(() => triggerRef.current?.focus())
    }
  }, [])

  const openBrowser = useCallback(
    (step: 'input' | 'output', draft?: LUTColorProfile | null) => {
      setBrowserInitialStep(step)
      setBrowserInitialDraft(draft ?? null)
      setBrowserOpen(true)
    },
    [],
  )

  if (!lookContract) return null

  return (
    <div className="space-y-2 pt-1">
      {view.status === 'confirmed' ? (
        <div className="grid min-w-0 gap-1.5 text-[0.78rem] leading-snug">
          <ContractTerm term={t('raw.lutContract.inputTerm')}>
            {view.profile.label}
          </ContractTerm>
          <ContractTerm term={t('raw.lutContract.outputTerm')}>
            {formatLUTContractOutput(view.output)}
          </ContractTerm>
          {/* A confirmed contract the preview still leaves out says why,
              rather than reading as applied. */}
          {previewLookReason && (
            <ContractNote data-raw-lut="preview-reason">
              {t(previewLookReasonMessageKey(previewLookReason))}
            </ContractNote>
          )}
        </div>
      ) : view.status === 'incomplete-output' ? (
        <div className="grid min-w-0 gap-1.5 text-[0.78rem] leading-snug">
          <ContractTerm term={t('raw.lutContract.inputTerm')}>
            {view.profile.label}
          </ContractTerm>
          <ContractTerm term={t('raw.lutContract.outputTerm')}>
            {getProfileOutputLabel(view.profile)}
          </ContractTerm>
          <ContractNote data-raw-lut="contract-status">
            {t('raw.lutContract.needsOutput')}
          </ContractNote>
        </div>
      ) : view.status === 'recommended' ? (
        <div className="grid min-w-0 gap-1.5 text-[0.78rem] leading-snug">
          <ContractTerm term={t('raw.lutContract.inputTerm')}>
            {view.recommendation.label}
            <span className="ml-1 font-normal text-lf-on-surface/55">
              · {t('raw.lutContract.recommendedBadge')}
            </span>
          </ContractTerm>
          <ContractTerm term={t('raw.lutContract.outputTerm')}>
            {view.completesContract
              ? getProfileOutputLabel(view.recommendation)
              : t('raw.lutContract.chooseOutput')}
            {view.completesContract && (
              <span className="ml-1 font-normal text-lf-on-surface/55">
                · {t('raw.lutContract.recommendedBadge')}
              </span>
            )}
          </ContractTerm>
          <ContractNote data-raw-lut="contract-status">
            {view.completesContract
              ? t('raw.lutContract.recommendedNote')
              : t('raw.lutContract.recommendedInputOnlyNote')}
          </ContractNote>
          {previewLookReason && (
            <p
              className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72"
              data-raw-lut="preview-reason"
            >
              {t(previewLookReasonMessageKey(previewLookReason))}
            </p>
          )}
          {view.completesContract ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-raw-lut="apply-contract"
              onClick={() => onSelect(view.recommendation)}
            >
              {t('raw.lutContract.applyContract')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="light"
              size="sm"
              data-raw-lut="choose-output"
              onClick={() => openBrowser('output', view.recommendation)}
            >
              {t('raw.lutContract.chooseOutput')}
            </Button>
          )}
        </div>
      ) : view.status === 'unsupported-output' ? (
        <ContractNote data-raw-lut="contract-status">
          {t('raw.lutContract.unsupportedOutput')}
        </ContractNote>
      ) : (
        <ContractNote data-raw-lut="contract-status">
          {view.issues?.join(' ') ?? t('raw.lutContract.unknown')}
        </ContractNote>
      )}

      {/* A format that fixes its contract (a Camera Raw profile, a recipe)
          offers no other. */}
      {!lookContract.fixed && (
        <>
          <Button
            ref={triggerRef}
            type="button"
            variant="light"
            size="sm"
            className="self-start [&_svg]:size-3.5"
            data-raw-lut="contract-change-button"
            aria-controls={browserId}
            aria-expanded={browserOpen}
            aria-haspopup="dialog"
            onClick={() => {
              if (browserOpen) {
                handleClose({ restoreFocus: true })
              } else {
                openBrowser('input')
              }
            }}
          >
            <SlidersHorizontal aria-hidden="true" />
            {t('raw.lutContract.change')}
          </Button>

          <LUTContractBrowser
            open={browserOpen}
            onClose={handleClose}
            suggestions={profileSuggestions}
            currentProfile={currentProfile}
            onSelect={onSelect}
            triggerRef={triggerRef}
            browserId={browserId}
            initialStep={browserInitialStep}
            initialInputDraft={browserInitialDraft}
          />
        </>
      )}
    </div>
  )
}
