import type { Oklch } from '@lumaforge/luma-color-runtime'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { RawToolCommands } from '../components/RawWorkflowContext'
import type { RecipeDraft } from '../services/look/recipe-draft'
import {
  addRecipePoint,
  recipeDraftOf,
  removeRecipePoint,
  renameRecipe,
  sameRecipeDraft,
  setRecipeTarget,
} from '../services/look/recipe-draft'
import { setRecipePick, useRecipePickValue } from '../state/recipe-pick.atoms'
import { useActiveLookValue } from '../state/workflow.atoms'

export interface RecipeEditorView {
  /** The recipe on the page as the user edits it; null when the look is not a recipe. */
  readonly draft: RecipeDraft | null
  readonly selected: number | null
  readonly select: (index: number) => void
  /** Rename the recipe; a blank or unchanged name changes nothing. */
  readonly rename: (title: string) => void
  readonly setTarget: (index: number, target: Oklch) => void
  readonly remove: (index: number) => void
  /** The stage waits for a click on the photo. */
  readonly picking: boolean
  /** Ask the stage for a pick; `canPick` is asked again when it answers. */
  readonly startPick: (canPick: () => boolean) => void
  readonly cancelPick: () => void
}

/**
 * The active recipe as its page edits it. Each edit shows at once and is
 * resolved as the page's look through `onRecipeEdit`, which resolves them
 * one at a time. The draft follows the page when another look lands, and
 * not when one of its own edits does; the newest edit not landing returns
 * the draft to the page's recipe. A pick asks the stage for its next click
 * on the photo and adds the color the look receives there; it belongs to
 * the recipe that asked, and ends when the page shows another.
 */
export function useRecipeEditor(
  commands: Pick<RawToolCommands, 'onRecipeEdit' | 'onRecipeSample'>,
): RecipeEditorView {
  const active = useActiveLookValue()
  const activeDraft = useMemo(() => recipeDraftOf(active), [active])
  const [draft, setDraft] = useState(activeDraft)
  const [selected, setSelected] = useState<number | null>(null)
  // Each time the page shows another recipe, or another look.
  const [lineage, setLineage] = useState(0)
  // The edits sent and not yet seen on the page, oldest first. One landing
  // can be seen after a newer one was sent.
  const sent = useRef<RecipeDraft[]>([])

  // Another recipe, or another look, took the page: edit what it is now. An
  // edit of this page landing is already in the draft, and the ones sent
  // before it can no longer land. The page's document landing again, as
  // Keep marks it kept, changes nothing here.
  const [seen, setSeen] = useState(activeDraft)
  if (activeDraft !== seen) {
    setSeen(activeDraft)
    const sameDocument =
      activeDraft !== null &&
      seen !== null &&
      sameRecipeDraft(activeDraft, seen)
    const landed = activeDraft
      ? sent.current.findIndex((next) => sameRecipeDraft(activeDraft, next))
      : -1
    if (landed >= 0) {
      sent.current = sent.current.slice(landed + 1)
    } else if (!sameDocument) {
      sent.current = []
      setDraft(activeDraft)
      setSelected(null)
      setLineage((at) => at + 1)
    }
  }

  const latest = useRef(draft)
  latest.current = draft
  const page = useRef(activeDraft)
  page.current = activeDraft
  const edit = (next: RecipeDraft) => {
    setDraft(next)
    latest.current = next
    sent.current = [...sent.current, next]
    void commands.onRecipeEdit(next)?.then((landed) => {
      // The newest edit did not land: the draft is the page's recipe again.
      if (!landed && latest.current === next) {
        sent.current = []
        latest.current = page.current
        setDraft(page.current)
      }
    })
  }

  const pick = useRecipePickValue()
  const owner = useRef(lineage)
  owner.current = lineage
  // A pick belongs to the recipe that asked: it ends with the section, or
  // when the page shows another look.
  useEffect(() => setRecipePick(null), [lineage])
  useEffect(() => () => setRecipePick(null), [])

  return {
    draft,
    selected,
    select: setSelected,
    rename: (title) => {
      if (!latest.current) return
      const next = renameRecipe(latest.current, title)
      if (next !== latest.current) edit(next)
    },
    setTarget: (index, target) => {
      if (latest.current) edit(setRecipeTarget(latest.current, index, target))
    },
    remove: (index) => {
      if (!latest.current) return
      edit(removeRecipePoint(latest.current, index))
      setSelected(null)
    },
    picking: pick !== null,
    startPick: (canPick) => {
      const asked = owner.current
      setRecipePick({
        onPick: (u, v) => {
          setRecipePick(null)
          const current = latest.current
          if (!current || owner.current !== asked || !canPick()) return
          const source = commands.onRecipeSample(u, v)
          if (!source) return
          const next = addRecipePoint(current, source)
          if (next === current) return
          edit(next)
          setSelected(next.points.length - 1)
        },
      })
    },
    cancelPick: () => setRecipePick(null),
  }
}
