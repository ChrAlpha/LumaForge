import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { lookSourceSha256 } from '@lumaforge/render-engine/manifest'
import { m } from 'motion/react'
import type { ComponentProps, RefObject } from 'react'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { clsxm } from '~/lib/cn'
import { surfaceFade } from '~/lib/spring'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import { useOnlineLutEntryLoader } from '../../hooks/useOnlineLutEntryLoader'
import type { UseOnlineLutSourcesResult } from '../../hooks/useOnlineLutSources'
import { useRawToolIntensity } from '../../hooks/useRawToolState'
import type {
  LookContractState,
  LookPageState,
} from '../../services/look/active-look'
import { canKeepLook } from '../../services/look/active-look'
import type { ActionAvailability } from '../../services/surface/derive-tool-availability'
import type { PreviewLookReason } from '../../services/surface/raw-reason'
import {
  previewLookReasonContractSide,
  strengthLookReason,
} from '../../services/surface/raw-reason'
import type { RawToolCommands } from '../RawWorkflowContext'
import type { LookStage } from '../ReferenceRenderContext'
import { handLostFocusTo } from '../shared/focus-handoff'
import type { ScrubFieldId } from './AdjustListPanel'
import { buildLookStripItems } from './mobile-look-strip'
import type { MobileLookView } from './mobile-stage-layout'
import type { LookContractStep } from './MobileLookFooter'
import { MobileLookFooter } from './MobileLookFooter'
import { MobileLookStrength } from './MobileLookStrength'
import { MobileLookStrip } from './MobileLookStrip'
import { MobileLutContractView } from './MobileLutContractView'
import { MobileRecipeView } from './MobileRecipeView'
import { useMobileLutContractEditor } from './useMobileLutContractEditor'

/** How long the Strength row's disabled reason stays in the footer. */
const STRENGTH_REASON_MS = 2500

/** Everything the mobile Look tool and the Looks sheet read and drive. */
export interface MobileLookControls {
  /** What the look draws on: the photo, or before one the reference scene. */
  stage: LookStage
  /** What the look page shows of the active look; null without one. */
  page: LookPageState | null
  /** The looks the library keeps. */
  library: LookLibraryView
  /** Processing or exporting: the look cannot change. */
  disabled: boolean
  /** Resolves once the load settles, applied or not. */
  onLookLoad: (files: File[]) => void | Promise<unknown>
  /** Resolves once the open settles, opened or not. */
  onLookOpen: (lookSha256: string) => void | Promise<unknown>
  onLookClear: () => void
  onLookKeep: () => void
  onLookRemove: (lookSha256: string) => void
  onLookExport: (lookSha256: string) => void
  onLookCompile: RawToolCommands['onLookCompile']
  onCompiledTake: RawToolCommands['onCompiledTake']
  onCompiledCardWrite: RawToolCommands['onCompiledCardWrite']
  onLookVerify: RawToolCommands['onLookVerify']
  onRecipeStart: RawToolCommands['onRecipeStart']
  onRecipeEdit: RawToolCommands['onRecipeEdit']
  onRecipeSample: RawToolCommands['onRecipeSample']
  /** The applied look's contract and what its source declares. */
  lookContract: LookContractState | null
  /** Why the preview does not draw the applied look; null when it does. */
  previewLookReason?: PreviewLookReason | null
  /** Try a contract on the applied look; Keep stores it. */
  onLookContractTry: (profile: LUTColorProfile) => void
  onlineLutSources?: UseOnlineLutSourcesResult
  onIntensityChange?: (value: number) => void
  /** Whether Strength can move, and why not. */
  strength: ActionAvailability
}

const EMPTY_RESOURCES: UseOnlineLutSourcesResult['state']['resources'] = []
const EMPTY_ENTRIES: UseOnlineLutSourcesResult['state']['entries'] = []

/** A file import the Look deck started and has not answered. */
export interface LookImportArm {
  /** The applied look's identity when the import began. */
  readonly baseline: string | null
  /** The page the import was made over; a landing replaces it. */
  readonly page: LookPageState | null
  /** The load settled with its look applied. */
  landed: boolean
}

/**
 * The Look tool: looks are tried on the photo. A strip of tiles (Original,
 * the active look, the user's looks, every online look, Import look), the
 * strength of the applied look, and a footer that says where its colour
 * contract stands, offers Keep, and leads to the Looks sheet.
 */
export function MobileLookDeck(props: {
  look: MobileLookControls
  /** The Looks sheet: its overview, or the applied look's page. */
  onOpenLooks: (view: 'overview' | 'look') => void
  /**
   * The strip, or the look contract chosen inline. The chrome owns it: the
   * contract view takes list-tool sizing, so the photo stays above it.
   */
  view: MobileLookView
  onViewChange: (view: MobileLookView) => void
  /**
   * The import the deck waits on. The chrome keeps it: the deck hides, and
   * unmounts, while a photo's pipeline is busy (a RAW still decoding, a
   * restore, an export), and an import can land across that, so the import
   * outlives the deck that started it.
   */
  importArm: RefObject<LookImportArm | null>
  /**
   * A Strength scrub reports on the Adjust channel, so it takes the same
   * focus: the HUD in the topbar band, the dock and topbar receding.
   */
  onScrubChange?: (field: ScrubFieldId | null) => void
}) {
  const { look, view, onViewChange } = props
  const { page } = look
  const [strengthScrubbing, setStrengthScrubbing] = useState(false)
  // Neighbours dim, they do not disappear: the look a scrub is weighing
  // stays in view.
  const siblingClass = clsxm(
    'transition-opacity duration-150',
    strengthScrubbing && 'pointer-events-none opacity-45',
  )
  const sources = look.onlineLutSources
  const strengthReasonId = useId()
  const [strengthReasonShown, setStrengthReasonShown] = useState(false)
  const strengthReason = strengthLookReason(look.strength.reason)
  const [dismissedFailureId, setDismissedFailureId] = useState<string | null>(
    null,
  )
  const [openingLookId, setOpeningLookId] = useState<string | null>(null)
  // Recorded by the LUT sources for every surface, so the applied tile
  // survives this deck remounting and loads made from the Looks sheet count.
  const loaded = sources?.loadedEntry ?? null
  const {
    loadingEntryId,
    failedEntryId,
    loadOnlineLutEntry,
    cancelOnlineLutEntry,
  } = useOnlineLutEntryLoader(sources, { replace: true })
  const editor = useMobileLutContractEditor({
    lookContract: look.lookContract,
    onLookContractTry: look.onLookContractTry,
    onClose: () => onViewChange('strip'),
  })
  const lookApplied = page !== null

  // Opened here, the editor starts at the step and draft asked for. Opened
  // from elsewhere (the export panel's blocked state, the look's page), it
  // starts where the contract stands, whether the deck mounts into the
  // contract view or already sits under the Looks sheet with the editor
  // left where an earlier edit ended.
  const startedHere = useRef(false)
  const openContract = (
    step?: LookContractStep,
    draft?: LUTColorProfile | null,
  ) => {
    editor.start(step, draft)
    startedHere.current = true
    onViewChange('contract')
  }
  const openContractRef = useRef(openContract)
  useEffect(() => {
    openContractRef.current = openContract
  })

  // No look, no contract to choose; no recipe, nothing to edit.
  const recipeApplied = page?.format === 'recipe'
  useEffect(() => {
    if (
      (view === 'contract' && !lookApplied) ||
      (view === 'recipe' && !recipeApplied)
    )
      onViewChange('strip')
  }, [lookApplied, onViewChange, recipeApplied, view])

  // Leaving the contract view (complete, or back) removes the control that
  // had focus. The footer's contract button takes it, or the applied tile
  // when the footer has none. The contract view takes focus on its own way
  // in.
  const rootRef = useRef<HTMLDivElement>(null)
  const shownView: MobileLookView =
    view === 'contract' && lookApplied
      ? 'contract'
      : view === 'recipe' && recipeApplied
        ? 'recipe'
        : 'strip'
  const startEditor = useRef(editor.start)
  useLayoutEffect(() => {
    startEditor.current = editor.start
  })
  // Cleared on every move, so a deck-started entry that did not move the
  // view (an import landing on an open contract) cannot skip the next one.
  useLayoutEffect(() => {
    if (shownView === 'contract' && !startedHere.current) startEditor.current()
    startedHere.current = false
  }, [shownView])
  const previousShownView = useRef(shownView)
  useEffect(() => {
    const previous = previousShownView.current
    previousShownView.current = shownView
    if (previous === 'strip' || shownView !== 'strip') return
    const root = rootRef.current
    handLostFocusTo(
      root?.querySelector<HTMLElement>(
        previous === 'recipe'
          ? '[data-mobile-look-edit-recipe]'
          : '[data-look-contract-button]',
      ) ??
        root?.querySelector<HTMLElement>(
          '[data-mobile-look-tile][aria-pressed="true"]',
        ),
    )
  }, [shownView])

  // A file the user imports opens its contract when nothing resolved it,
  // once the page reports the look it landed. Armed by the import alone: an
  // import that lands nothing or lands the look already applied, or a look
  // chosen from the strip, disarms it, so a later unrelated look never opens
  // a contract by surprise. The load settles and the page reports its look
  // in either order: the page may follow the settle by a commit when the
  // import lands while a render is under way.
  const { importArm } = props
  const disarmImport = () => {
    importArm.current = null
  }
  const appliedIdentity = page
    ? `${lookSourceSha256(page.source)}|${page.title}`
    : null
  const latestPage = useRef(page)
  useLayoutEffect(() => {
    latestPage.current = page
  })
  const contractStatus = editor.contractView.status
  useEffect(() => {
    const arm = importArm.current
    if (!arm || page === arm.page) return
    if (appliedIdentity !== arm.baseline) {
      importArm.current = null
      if (appliedIdentity && contractStatus !== 'confirmed') {
        openContractRef.current()
      }
      return
    }
    // The same look landed again: nothing to open. Before the settle says
    // so, the settle ends the import instead.
    if (arm.landed) importArm.current = null
  }, [appliedIdentity, contractStatus, importArm, page])

  useEffect(() => {
    if (!strengthReasonShown) return
    const timer = setTimeout(setStrengthReasonShown, STRENGTH_REASON_MS, false)
    return () => clearTimeout(timer)
  }, [strengthReasonShown])

  const resources = sources?.state.resources ?? EMPTY_RESOURCES
  const entries = sources?.state.entries ?? EMPTY_ENTRIES
  const items = useMemo(
    () =>
      buildLookStripItems({
        resources,
        entries,
        page,
        library: look.library,
        loaded,
      }),
    [resources, entries, page, look.library, loaded],
  )
  // A confirmed contract the preview still leaves out needs another choice
  // as much as an open one does.
  const appliedNeedsContract =
    lookApplied &&
    (contractStatus !== 'confirmed' ||
      previewLookReasonContractSide(look.previewLookReason) !== null)

  const failedEntry =
    failedEntryId && failedEntryId !== dismissedFailureId
      ? entries.find((entry) => entry.id === failedEntryId)
      : undefined

  const loadEntry = (entryId: string) => {
    disarmImport()
    setDismissedFailureId(null)
    void loadOnlineLutEntry(entryId)
  }

  const openLook = (lookSha256: string) => {
    disarmImport()
    setDismissedFailureId(failedEntryId)
    // A catalog look still on its way must not land after this one.
    cancelOnlineLutEntry()
    setOpeningLookId(lookSha256)
    const settle = () =>
      setOpeningLookId((current) => (current === lookSha256 ? null : current))
    const opening = look.onLookOpen(lookSha256)
    if (opening) opening.then(settle, settle)
    else settle()
  }

  const canKeep = canKeepLook(page, look.library.status === 'ready')

  if (shownView === 'recipe') {
    return (
      <m.div
        ref={rootRef}
        key="recipe"
        data-mobile-look-deck="recipe"
        className="h-full min-h-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={surfaceFade}
      >
        <MobileRecipeView
          commands={look}
          disabled={look.disabled}
          onClose={() => onViewChange('strip')}
        />
      </m.div>
    )
  }

  if (view === 'contract' && page) {
    return (
      <m.div
        ref={rootRef}
        key="contract"
        data-mobile-look-deck="contract"
        className="h-full min-h-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={surfaceFade}
      >
        <MobileLutContractView lutName={page.title} editor={editor} />
      </m.div>
    )
  }

  return (
    <m.div
      ref={rootRef}
      key="strip"
      data-mobile-look-deck="strip"
      // A single shrinkable column: the strip's scroller is as wide as all
      // of its tiles, and an auto column would grow to that width and push
      // Strength and the footer off the screen.
      className="grid grid-cols-[minmax(0,1fr)] gap-2"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={surfaceFade}
    >
      <div
        data-sibling-scrubbing={strengthScrubbing || undefined}
        className={siblingClass}
      >
        <MobileLookStrip
          items={items}
          loadingEntryId={loadingEntryId}
          failedEntryId={failedEntryId}
          entryLoadProgress={sources?.entryLoadProgress ?? null}
          openingLookId={openingLookId}
          disabled={look.disabled}
          appliedNeedsContract={appliedNeedsContract}
          onSelectOriginal={() => {
            disarmImport()
            setDismissedFailureId(failedEntryId)
            // A look still on its way must not land after the Original:
            // Clear drops it, a new recipe included.
            cancelOnlineLutEntry()
            look.onLookClear()
          }}
          onSelectEntry={loadEntry}
          onCancelEntry={cancelOnlineLutEntry}
          onOpenLook={openLook}
          onOpenPage={() => props.onOpenLooks('look')}
          onNewRecipe={() => {
            disarmImport()
            setDismissedFailureId(failedEntryId)
            cancelOnlineLutEntry()
            // The recipe opens once it is the page's look.
            void look.onRecipeStart()?.then((landed) => {
              if (landed) onViewChange('recipe')
            })
          }}
          onImport={(files) => {
            setDismissedFailureId(failedEntryId)
            cancelOnlineLutEntry()
            const arm = { baseline: appliedIdentity, page, landed: false }
            importArm.current = arm
            const settling = look.onLookLoad(files)
            // Without a promise there is no settle to wait for; the next
            // strip tap disarms it instead.
            if (settling) {
              const settle = (outcome: unknown) => {
                if (importArm.current !== arm) return
                // Landed before the page reported it: the page's report
                // answers. Landed and already reported as the same look, or
                // landed nothing: the import is over.
                if (outcome === 'loaded' && latestPage.current === arm.page) {
                  arm.landed = true
                } else {
                  importArm.current = null
                }
              }
              settling.then(settle, () => settle('failed'))
            }
          }}
        />
      </div>
      <LookStrengthRow
        onChange={look.onIntensityChange}
        disabled={!look.strength.available}
        describedBy={strengthReason ? strengthReasonId : undefined}
        onBlockedPress={
          strengthReason ? () => setStrengthReasonShown(true) : undefined
        }
        activeScrub={strengthScrubbing}
        onScrubChange={(scrubbing) => {
          setStrengthScrubbing(scrubbing)
          props.onScrubChange?.(scrubbing ? { kind: 'strength' } : null)
        }}
      />
      <div
        data-sibling-scrubbing={strengthScrubbing || undefined}
        className={siblingClass}
      >
        <MobileLookFooter
          lookApplied={lookApplied}
          stage={look.stage}
          contractView={editor.contractView}
          previewLookReason={look.previewLookReason}
          contractFixed={look.lookContract?.fixed ?? false}
          failure={
            failedEntry
              ? {
                  label: failedEntry.title,
                  onRetry: () => loadEntry(failedEntry.id),
                }
              : null
          }
          strengthReason={strengthReason}
          strengthReasonShown={strengthReasonShown}
          strengthReasonId={strengthReasonId}
          keep={
            canKeep && page
              ? {
                  changed: page.standing === 'changed',
                  onKeep: look.onLookKeep,
                }
              : null
          }
          disabled={look.disabled}
          onEditRecipe={
            recipeApplied ? () => onViewChange('recipe') : undefined
          }
          onOpenContract={openContract}
          onApplyRecommendation={look.onLookContractTry}
          onOpenLooks={() => props.onOpenLooks('overview')}
        />
      </div>
    </m.div>
  )
}

/**
 * The Strength row over the strength it sets. It reads the strength itself,
 * so a Strength scrub renders the row and leaves the strip alone.
 */
function LookStrengthRow(
  props: Omit<ComponentProps<typeof MobileLookStrength>, 'value'>,
) {
  const value = useRawToolIntensity()
  return <MobileLookStrength value={value} {...props} />
}
