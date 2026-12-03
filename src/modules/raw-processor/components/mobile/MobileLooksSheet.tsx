import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowLeft, X } from 'lucide-react'
import { AnimatePresence, m, useDragControls } from 'motion/react'
import { useEffect } from 'react'

import { IconButton } from '~/components/ui/button'
import { Dialog } from '~/components/ui/dialog'
import { useI18n } from '~/lib/i18n'
import { sheetSpring } from '~/lib/spring'

import { useToolMotion } from '../../motion'
import type { MobileLookControls } from './MobileLookDeck'
import { MobileLookPage } from './MobileLookPage'
import { MobileLooksLibrary } from './MobileLooksLibrary'
import { MobileLutCatalogView } from './MobileLutCatalogView'
import { MobileLutOnlineSourcesSection } from './MobileLutOnlineSourcesSection'
import { useMobileLooksSheetController } from './useMobileLooksSheetController'

export interface MobileLooksSheetProps {
  /** The view the sheet opens on; null while it is closed. */
  openOn: 'overview' | 'look' | null
  onClose: () => void
  look: MobileLookControls
  /** Close the sheet and choose the applied look's contract in the deck. */
  onChangeContract: () => void
  /** Close the sheet and edit the applied recipe in the deck. */
  onEditRecipe: () => void
}

const headerButton =
  'size-[44px] rounded-md bg-transparent text-lf-on-photo-ink/55 transition-colors hover:bg-lf-on-photo-bg-strong hover:text-lf-on-photo-ink [&_svg]:size-5 [&_svg]:stroke-current'

/**
 * The Looks sheet: the user's looks and the catalogs to try looks from, the
 * applied look's page, and a full catalog view for a big source. Trying a
 * look happens in the Look deck, on the photo; the sheet gets out of the
 * photo's way once a look is chosen.
 */
export function MobileLooksSheet(props: MobileLooksSheetProps) {
  const { t } = useI18n()
  const { prefersReduced } = useToolMotion()
  const dragControls = useDragControls()
  const { look } = props
  const sources = look.onlineLutSources
  const open = props.openOn !== null

  const {
    view,
    onlineSourceInputId,
    overviewBodyRef,
    catalogBodyRef,
    entriesByResourceId,
    issuesByResourceId,
    selectedResource,
    selectedEntries,
    selectedIssues,
    selectedResourceLoading,
    selectedEntryGroups,
    returnToOverview,
    openCatalogResource,
    openLookPage,
  } = useMobileLooksSheetController({
    openOn: props.openOn,
    lookApplied: look.page !== null,
    onlineLutSources: sources,
  })

  // The sheet lists every source's catalog, so it asks for them while it is
  // open, never while it is mounted closed. Activation skips a catalog
  // already requested; a failed one waits for its Refresh.
  const activateCatalogs = sources?.activateCatalogs
  useEffect(() => {
    if (open) activateCatalogs?.()
  }, [activateCatalogs, open])

  const viewMotion = prefersReduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
      }
    : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -8 },
      }

  const renderOverview = () => (
    <m.div
      key="overview"
      ref={overviewBodyRef}
      className="grid min-h-0 content-start gap-5 overflow-y-auto px-4 pb-5 pt-1"
      {...viewMotion}
      transition={sheetSpring}
    >
      <MobileLooksLibrary
        look={look}
        onOpenPage={openLookPage}
        onOpened={props.onClose}
      />
      {sources && (
        // A held look takes no catalog entry either.
        <fieldset
          disabled={look.disabled}
          className="m-0 grid min-w-0 gap-2 border-0 p-0"
        >
          <h3 className="m-0 text-[0.68rem] font-semibold uppercase tracking-[0.08em] text-lf-on-photo-ink/55">
            {t('raw.library.catalogs')}
          </h3>
          <MobileLutOnlineSourcesSection
            onlineLutSources={sources}
            sourceInputId={onlineSourceInputId}
            entriesByResourceId={entriesByResourceId}
            issuesByResourceId={issuesByResourceId}
            onBrowseResource={openCatalogResource}
          />
        </fieldset>
      )}
    </m.div>
  )

  const renderLook = () => (
    <m.div
      key="look"
      className="grid min-h-0 content-start overflow-y-auto px-4 pb-5 pt-1"
      {...viewMotion}
      transition={sheetSpring}
    >
      <MobileLookPage
        look={look}
        onChangeContract={props.onChangeContract}
        onEditRecipe={props.onEditRecipe}
      />
    </m.div>
  )

  const renderCatalog = () => (
    <MobileLutCatalogView
      bodyRef={catalogBodyRef}
      viewMotion={viewMotion}
      selectedResource={selectedResource}
      selectedEntries={selectedEntries}
      selectedIssues={selectedIssues}
      selectedResourceLoading={selectedResourceLoading}
      selectedEntryGroups={selectedEntryGroups}
      disabled={look.disabled}
      lutSources={sources}
      entryLoadProgress={sources?.entryLoadProgress ?? null}
      onCancelEntryLoad={sources?.cancelEntryLoad}
      // The look lands on the photo, so the sheet gets out of its way.
      onEntryLoaded={props.onClose}
    />
  )

  const title =
    view === 'catalog' && selectedResource
      ? selectedResource.label || selectedResource.url
      : view === 'look' && look.page
        ? look.page.title
        : t('raw.library.title')

  return (
    <Dialog
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) props.onClose()
      }}
    >
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Content
              asChild
              forceMount
              aria-describedby={undefined}
              onPointerDownOutside={(event) => event.preventDefault()}
              onInteractOutside={(event) => event.preventDefault()}
              // A deck view the sheet closed for (Edit recipe, Change
              // contract) took focus as it opened: the sheet leaves it there.
              onCloseAutoFocus={(event) => {
                const active = document.activeElement
                if (active && active !== document.body) event.preventDefault()
              }}
            >
              <m.aside
                key="looks-sheet"
                data-mobile-substrate="ink-sheet"
                data-mobile-looks-view={view}
                className="absolute inset-x-0 bottom-0 z-[46] grid max-h-[82%] grid-rows-[auto_minmax(0,1fr)] rounded-t-xl border-t border-lf-on-photo-bord-soft bg-gradient-to-t from-[oklch(0.092_0.006_255/0.96)] via-[oklch(0.118_0.006_255/0.94)] to-[oklch(0.16_0.007_255/0.88)] pb-safe-offset-3 text-lf-on-photo-ink shadow-[0_-18px_42px_oklch(0.04_0.006_255/0.58),inset_0_1px_0_oklch(0.96_0.006_255/0.06)] backdrop-blur-background"
                initial={prefersReduced ? { opacity: 0 } : { y: '100%' }}
                animate={prefersReduced ? { opacity: 1 } : { y: '0%' }}
                exit={prefersReduced ? { opacity: 0 } : { y: '100%' }}
                transition={sheetSpring}
                drag={prefersReduced ? false : 'y'}
                dragControls={dragControls}
                dragListener={false}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 0.4 }}
                onDragEnd={(_, info) => {
                  if (info.offset.y > 80 || info.velocity.y > 500)
                    props.onClose()
                }}
              >
                <div
                  className="grid gap-2 px-3.5 pb-3 pt-2.5"
                  onPointerDown={(event) => dragControls.start(event)}
                >
                  <div
                    aria-hidden="true"
                    className="mx-auto h-1 w-9 rounded-lf-pill bg-lf-on-photo-ink/28"
                  />
                  <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2.5">
                    {view !== 'overview' ? (
                      <IconButton
                        icon={ArrowLeft}
                        aria-label={t('raw.mobile.looks.back')}
                        onClick={returnToOverview}
                        className={headerButton}
                      />
                    ) : (
                      <span aria-hidden="true" />
                    )}
                    <DialogPrimitive.Title asChild>
                      <h2 className="m-0 min-w-0 truncate text-center text-lf-body font-semibold text-lf-on-photo-ink">
                        {title}
                      </h2>
                    </DialogPrimitive.Title>
                    <IconButton
                      icon={X}
                      aria-label={t('raw.mobile.looks.close')}
                      onClick={props.onClose}
                      className={headerButton}
                    />
                  </div>
                </div>

                <AnimatePresence mode="popLayout" initial={false}>
                  {view === 'overview'
                    ? renderOverview()
                    : view === 'look'
                      ? renderLook()
                      : renderCatalog()}
                </AnimatePresence>
              </m.aside>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  )
}
