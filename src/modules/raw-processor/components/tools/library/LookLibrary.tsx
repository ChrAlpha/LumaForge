import { Pipette, Trash2 } from 'lucide-react'
import { memo } from 'react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'
import type { LibraryEntry } from '~/lib/looks/look-library'

import type { LookLibraryView } from '../../../hooks/stages/look/useLookLibraryView'
import type { UseOnlineLutSourcesResult } from '../../../hooks/useOnlineLutSources'
import type { LookPageState } from '../../../services/look/active-look'
import { sharedTitleIdentities } from '../../../services/look/look-page-facts'
import { LookDropzone } from '../../Dropzone'
import { OnlineLutSourceControls } from '../lut/OnlineLutSourceControls'

const ROW_CLASS =
  'flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[0.78rem] leading-tight transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lf-green'

function entryTitle(entry: LibraryEntry, t: ReturnType<typeof useI18n>['t']) {
  if (entry.state === 'needs-newer') return t('raw.library.needsNewerEntry')
  return entry.title ?? t('raw.library.damaged')
}

/**
 * The looks the library keeps, the candidate on the page when it is not
 * kept, adding a look from a file, and the catalogs to try looks from. A
 * look is opened by choosing it; it becomes the active look.
 */
export const LookLibrary = memo(
  ({
    library,
    page,
    disabled,
    onLookLoad,
    onNewRecipe,
    onOpen,
    onRemove,
    onlineLutSources,
  }: {
    library: LookLibraryView
    /** The active look, to mark its entry or show it as a candidate. */
    page: LookPageState | null
    /** Looks cannot change now (an export runs or holds the preview). */
    disabled: boolean
    onLookLoad: (files: File[]) => void
    /** Start an empty recipe as the active look. */
    onNewRecipe: () => void
    onOpen: (lookSha256: string) => void
    onRemove: (lookSha256: string) => void
    onlineLutSources?: UseOnlineLutSourcesResult
  }) => {
    const { t } = useI18n()
    const candidate = page && page.standing === 'candidate' ? page : null
    const activeId = page?.libraryId ?? null
    const identities = sharedTitleIdentities(
      library.status === 'ready' ? library.entries : [],
    )

    return (
      <section
        className="grid min-w-0 gap-3"
        aria-label={t('raw.library.aria')}
        data-raw-look-library={library.status}
      >
        <LookDropzone onFileDrop={onLookLoad} disabled={disabled} />
        <button
          type="button"
          disabled={disabled}
          data-raw-look-new-recipe
          onClick={onNewRecipe}
          className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md px-2.5 text-[0.72rem] font-semibold text-lf-on-surface/85 transition-colors duration-150 enabled:hover:bg-[oklch(0.96_0.006_255/0.06)] enabled:hover:text-lf-on-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3.5"
        >
          <Pipette aria-hidden="true" />
          {t('raw.look.recipe.new')}
        </button>

        {candidate && (
          <div
            className={clsxm(ROW_CLASS, 'bg-lf-green/10 text-lf-on-surface')}
            data-raw-look-candidate
            aria-current="true"
          >
            <span className="min-w-0 flex-1 truncate" title={candidate.title}>
              {candidate.title}
            </span>
            <span className="shrink-0 text-[0.68rem] text-lf-on-surface/60">
              {t('raw.look.standing.candidate')}
            </span>
          </div>
        )}

        {library.status === 'ready' ? (
          library.entries.length === 0 ? (
            <p className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72">
              {t('raw.library.empty')}
            </p>
          ) : (
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {library.entries.map((entry) => {
                const title = entryTitle(entry, t)
                const identity = identities.get(entry.lookSha256)
                const active = entry.lookSha256 === activeId
                return (
                  <li
                    key={entry.lookSha256}
                    className="flex min-w-0 items-center gap-1"
                    data-raw-look-entry={entry.state}
                  >
                    {entry.state === 'ok' ? (
                      <button
                        type="button"
                        className={clsxm(
                          ROW_CLASS,
                          active
                            ? 'bg-lf-green/10 text-lf-on-surface'
                            : 'text-lf-on-surface/80 hover:bg-[oklch(from_var(--color-lf-on-surface)_l_c_h_/_0.05)] hover:text-lf-on-surface',
                        )}
                        aria-current={active ? 'true' : undefined}
                        disabled={disabled}
                        title={title}
                        onClick={() => onOpen(entry.lookSha256)}
                      >
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                        {/* A space, so the row's name reads title then identity. */}
                        {identity && ' '}
                        {identity && (
                          <span
                            className="shrink-0 font-mono text-[0.66rem] text-lf-on-surface/50"
                            data-raw-look-entry-identity
                          >
                            {identity}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span
                        className={clsxm(ROW_CLASS, 'text-lf-on-surface/55')}
                        title={entry.state === 'damaged' ? entry.issue : title}
                      >
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                      </span>
                    )}
                    {entry.state === 'damaged' && (
                      <button
                        type="button"
                        className="inline-grid size-8 shrink-0 place-items-center rounded-md text-lf-on-surface/55 hover:bg-[oklch(from_var(--color-lf-on-surface)_l_c_h_/_0.06)] hover:text-lf-on-surface focus-visible:outline-2 focus-visible:outline-lf-green [&_svg]:size-3.5"
                        disabled={disabled}
                        aria-label={t('raw.library.remove', { name: title })}
                        title={t('raw.library.remove', { name: title })}
                        onClick={() => onRemove(entry.lookSha256)}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )
        ) : (
          <p
            className="m-0 text-[0.72rem] leading-relaxed text-lf-on-surface/72"
            role={library.status === 'opening' ? undefined : 'status'}
          >
            {library.status === 'opening'
              ? t('raw.library.opening')
              : library.status === 'needs-newer'
                ? t('raw.library.needsNewer')
                : t('raw.library.unavailable')}
          </p>
        )}

        {onlineLutSources && (
          // A held look takes no catalog entry either.
          <fieldset
            disabled={disabled}
            className="m-0 grid min-w-0 gap-2 border-0 p-0"
          >
            <h3 className="m-0 text-[0.68rem] font-semibold uppercase tracking-[0.08em] text-lf-on-surface/55">
              {t('raw.library.catalogs')}
            </h3>
            <OnlineLutSourceControls
              onlineLutSources={onlineLutSources}
              disabled={disabled}
            />
          </fieldset>
        )}
      </section>
    )
  },
)
