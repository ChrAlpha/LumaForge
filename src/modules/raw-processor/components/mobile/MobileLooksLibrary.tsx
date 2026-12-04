import { ChevronRight, Trash2 } from 'lucide-react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import type { LookStanding } from '../../services/look/active-look'
import { LOOK_STANDING_COPY } from '../../services/look/active-look'
import { sharedTitleIdentities } from '../../services/look/look-page-facts'
import { isActiveLookListed } from './mobile-look-strip'
import type { MobileLookControls } from './MobileLookDeck'

const rowClass =
  'flex min-h-12 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left text-[0.86rem] leading-tight transition-[background-color,color,translate] duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45'

/**
 * The user's looks in the Looks sheet: the applied look first when the
 * listing does not hold it, then the kept looks, newest first, and the
 * entries this build cannot open, named for what they are. The applied look
 * opens its page; another look opens on the photo.
 */
export function MobileLooksLibrary({
  look,
  onOpenPage,
  onOpened,
}: {
  look: MobileLookControls
  onOpenPage: () => void
  /** A look was chosen: the sheet gets out of the photo's way. */
  onOpened: () => void
}) {
  const { t } = useI18n()
  const { page, library, disabled } = look
  const listed = isActiveLookListed(page, library)
  const identities = sharedTitleIdentities(
    library.status === 'ready' ? library.entries : [],
  )
  const identityOf = (lookSha256: string) => {
    const identity = identities.get(lookSha256)
    // A space, so the row's name reads title then identity.
    return (
      identity && (
        <>
          {' '}
          <span
            className="shrink-0 font-mono text-[0.7rem] text-lf-on-photo-ink/55"
            data-mobile-looks-entry-identity
          >
            {identity}
          </span>
        </>
      )
    )
  }

  const appliedRow = (
    title: string,
    standing: LookStanding,
    lookSha256: string | null,
  ) => (
    <button
      type="button"
      data-mobile-looks-entry="applied"
      aria-current="true"
      onClick={onOpenPage}
      className={clsxm(
        rowClass,
        'bg-[oklch(0.96_0.006_255/0.07)] text-lf-on-photo-ink',
      )}
    >
      <span className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      {lookSha256 && identityOf(lookSha256)}
      <span
        className={clsxm(
          'shrink-0 text-[0.72rem] font-semibold',
          standing === 'kept' ? 'text-lf-green' : 'text-lf-on-photo-ink/62',
        )}
      >
        {t(LOOK_STANDING_COPY[standing])}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-lf-on-photo-ink/55"
      />
    </button>
  )

  return (
    <section
      className="grid gap-2"
      aria-label={t('raw.library.aria')}
      data-mobile-looks-library={library.status}
    >
      <h3 className="m-0 text-[0.68rem] font-semibold uppercase tracking-[0.08em] text-lf-on-photo-ink/55">
        {t('raw.library.aria')}
      </h3>
      <ul className="m-0 grid list-none gap-1 p-0">
        {page && !listed && (
          <li>{appliedRow(page.title, page.standing, null)}</li>
        )}
        {library.status === 'ready' &&
          library.entries.map((entry) => {
            if (entry.state === 'ok') {
              if (page && entry.lookSha256 === page.libraryId)
                return (
                  <li key={entry.lookSha256}>
                    {appliedRow(
                      entry.record.title,
                      page.standing,
                      entry.lookSha256,
                    )}
                  </li>
                )
              return (
                <li key={entry.lookSha256}>
                  <button
                    type="button"
                    data-mobile-looks-entry="ok"
                    disabled={disabled}
                    onClick={() => {
                      void look.onLookOpen(entry.lookSha256)
                      onOpened()
                    }}
                    className={clsxm(
                      rowClass,
                      'text-lf-on-photo-ink/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.05)] enabled:hover:text-lf-on-photo-ink',
                    )}
                  >
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={entry.record.title}
                    >
                      {entry.record.title}
                    </span>
                    {identityOf(entry.lookSha256)}
                  </button>
                </li>
              )
            }
            const title =
              entry.state === 'needs-newer'
                ? t('raw.library.needsNewerEntry')
                : (entry.title ?? t('raw.library.damaged'))
            return (
              <li
                key={entry.lookSha256}
                className="flex min-w-0 items-center"
                data-mobile-looks-entry={entry.state}
              >
                <span
                  className="min-w-0 flex-1 truncate px-3 text-[0.86rem] text-lf-on-photo-ink/55"
                  title={entry.state === 'damaged' ? entry.issue : title}
                >
                  {title}
                </span>
                {entry.state === 'damaged' && (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={t('raw.library.remove', { name: title })}
                    onClick={() => look.onLookRemove(entry.lookSha256)}
                    className="grid size-11 shrink-0 place-items-center rounded-md text-lf-on-photo-ink/55 transition-colors hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 disabled:opacity-45 [&_svg]:size-4"
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
              </li>
            )
          })}
      </ul>
      {library.status === 'ready' ? (
        library.entries.length === 0 &&
        !page && (
          <p className="m-0 text-[0.78rem] leading-relaxed text-lf-on-photo-ink/62">
            {t('raw.library.empty')}
          </p>
        )
      ) : (
        <p
          className="m-0 text-[0.78rem] leading-relaxed text-lf-on-photo-ink/62"
          role={library.status === 'opening' ? undefined : 'status'}
        >
          {library.status === 'opening'
            ? t('raw.library.opening')
            : library.status === 'needs-newer'
              ? t('raw.library.needsNewer')
              : t('raw.library.unavailable')}
        </p>
      )}
    </section>
  )
}
