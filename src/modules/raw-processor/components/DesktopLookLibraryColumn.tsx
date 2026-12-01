import { isRawLibraryColumnViewport, useViewport } from '~/hooks/common'
import { useI18n } from '~/lib/i18n'

import { DesktopLookLibrary } from './tools/library/DesktopLookLibrary'

/**
 * The look library as a column beside the stage, on a desktop surface wide
 * enough for it; narrower, the rail shows it as its first card instead.
 */
export function DesktopLookLibraryColumn() {
  const { t } = useI18n()
  const shown = useViewport(isRawLibraryColumnViewport)
  if (!shown) return null
  return (
    <aside
      className="min-h-0 min-w-0 overflow-y-auto border-r border-lf-on-photo-bord-soft bg-lf-on-photo-bg px-3 py-3 [scrollbar-color:var(--color-scrollbar-thumb)_transparent] [scrollbar-width:thin]"
      aria-label={t('raw.library.title')}
      data-raw-look-library-column
    >
      <h2 className="m-0 mb-3 text-sm font-semibold text-lf-on-surface">
        {t('raw.library.title')}
      </h2>
      <DesktopLookLibrary />
    </aside>
  )
}
