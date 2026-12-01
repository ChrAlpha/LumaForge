import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { Copy, Download, Trash2, X } from 'lucide-react'
import { memo } from 'react'

import { Button } from '~/components/ui/button'
import { useI18n } from '~/lib/i18n'

import type {
  LookContractState,
  LookPageState,
} from '../../../services/look/active-look'
import type { PreviewLookReason } from '../../../services/surface/raw-reason'
import { LUTProfileStatus } from '../lut/LUTProfileStatus'

const STANDING_LABELS = {
  kept: 'raw.look.standing.kept',
  candidate: 'raw.look.standing.candidate',
  changed: 'raw.look.standing.changed',
} as const

/** The short form of a digest a person compares by eye. */
function shortDigest(sha256: string) {
  return sha256.slice(0, 12)
}

const TERM = 'text-lf-on-surface/55'
const VALUE = 'm-0 flex min-w-0 text-lf-on-surface/85'

/**
 * Where the look comes from, one fact per row so none is cut off: its file,
 * format and bytes, or its catalog entry, license and catalog.
 */
function SourceRows({ page }: { page: LookPageState }) {
  const { t } = useI18n()
  const { source } = page
  if (source.kind === 'file')
    return (
      <>
        <dt className={TERM}>{t('raw.look.source')}</dt>
        <dd className={VALUE}>
          <span className="min-w-0 truncate" title={source.filename}>
            {source.filename}
          </span>
        </dd>
        <dt className={TERM}>{t('raw.look.format')}</dt>
        <dd className={VALUE}>{page.format}</dd>
        <dt className={TERM}>{t('raw.look.sourceSha256')}</dt>
        <dd className={`${VALUE} font-mono`} title={source.sha256}>
          {shortDigest(source.sha256)}
        </dd>
      </>
    )
  return (
    <>
      <dt className={TERM}>{t('raw.look.source')}</dt>
      <dd className={VALUE}>
        <span
          className="min-w-0 truncate"
          title={`${source.entry_id} ${source.entry_version}`}
        >
          {source.entry_id} {source.entry_version}
        </span>
      </dd>
      <dt className={TERM}>{t('raw.look.license')}</dt>
      <dd className={VALUE}>{source.license}</dd>
      <dt className={TERM}>{t('raw.look.catalog')}</dt>
      <dd className={VALUE}>
        <span
          className="min-w-0 truncate"
          title={source.catalog_url ?? source.entry_url}
        >
          {source.catalog_url
            ? new URL(source.catalog_url).host
            : t('raw.look.entryDirect')}
        </span>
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
    hasImage,
    lookContract,
    previewLookReason,
    disabled,
    onContractTry,
    onKeep,
    onExport,
    onRemove,
    onClear,
  }: {
    page: LookPageState | null
    /** A photo is open: without a look the page points to choosing one. */
    hasImage: boolean
    lookContract: LookContractState | null
    previewLookReason: PreviewLookReason | null
    /** Looks cannot change now (an export runs or holds the preview). */
    disabled: boolean
    onContractTry: (profile: LUTColorProfile) => void
    onKeep: () => void
    onExport: (lookSha256: string) => void
    onRemove: (lookSha256: string) => void
    onClear: () => void
  }) => {
    const { t } = useI18n()

    if (!page) {
      return (
        <p
          className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72"
          data-raw-look-page="empty"
        >
          {hasImage ? t('raw.look.emptyWithPhoto') : t('raw.lutContract.empty')}
        </p>
      )
    }

    const kept = page.standing === 'kept'
    const canKeep = !kept && page.lookSha256 !== null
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
            {t(STANDING_LABELS[page.standing])}
          </span>
        </div>

        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[0.72rem] leading-snug">
          <SourceRows page={page} />
          <dt className="text-lf-on-surface/55">{t('raw.look.identity')}</dt>
          <dd className="m-0 flex min-w-0 items-center gap-1.5 font-mono text-lf-on-surface/85">
            {page.lookSha256 ? (
              <>
                <span data-raw-look-sha256={page.lookSha256}>
                  {shortDigest(page.lookSha256)}
                </span>
                <button
                  type="button"
                  className="inline-grid size-5 place-items-center rounded text-lf-on-surface/55 hover:text-lf-on-surface focus-visible:outline-2 focus-visible:outline-lf-green [&_svg]:size-3"
                  aria-label={t('raw.look.copyIdentity')}
                  title={t('raw.look.copyIdentity')}
                  onClick={() =>
                    void navigator.clipboard?.writeText(page.lookSha256!)
                  }
                >
                  <Copy aria-hidden="true" />
                </button>
              </>
            ) : (
              <span className="font-sans text-lf-on-surface/60">
                {t('raw.look.pending')}
              </span>
            )}
          </dd>
          {page.hdrRendition !== null && (
            <>
              <dt className="text-lf-on-surface/55">
                {t('raw.look.renditions')}
              </dt>
              <dd className="m-0 text-lf-on-surface/85">
                {page.hdrRendition
                  ? t('raw.look.sdrHdr')
                  : t('raw.look.sdrOnly')}
              </dd>
            </>
          )}
        </dl>

        {/* A held look takes no contract: the fieldset disables every
            control of the contract rail at once. */}
        <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
          <LUTProfileStatus
            key={lookContract?.sourceKey ?? page.title}
            lookContract={lookContract}
            previewLookReason={previewLookReason}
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
              disabled={disabled}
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
