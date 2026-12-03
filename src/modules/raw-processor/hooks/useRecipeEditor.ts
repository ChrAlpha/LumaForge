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
  readonly rename: (title: string) => void
  readonly setTarget: (index: number, target: Oklch) => void
  readonly remove: (index: number) => void
  /** The stage waits for a click on the photo. */
  readonly picking: boolean
  readonly startPick: () => void
  readonly cancelPick: () => void
}

/**
 * The active recipe as its page edits it. Each edit shows at once and is
 * resolved as the page's look through `onRecipeEdit`, one at a time: a newer
 * edit replaces one still waiting, so a slider scrub resolves its latest
 * value. The draft follows the page when another look lands, and not when
 * its own edit does. A pick asks the stage for its next click on the photo
 * and adds the color the look receives there.
 */
export function useRecipeEditor(
  commands: Pick<RawToolCommands, 'onRecipeEdit' | 'onRecipeSample'>,
): RecipeEditorView {
  const active = useActiveLookValue()
  const activeDraft = useMemo(() => recipeDraftOf(active), [active])
  const [draft, setDraft] = useState(activeDraft)
  const [selected, setSelected] = useState<number | null>(null)
  // The edits sent and not yet seen on the page, oldest first. One landing
  // can be seen after a newer one was sent.
  const sent = useRef<RecipeDraft[]>([])

  // Another recipe, or another look, took the page: edit what it is now. An
  // edit of this page landing is already in the draft, and the ones sent
  // before it can no longer land.
  const [seen, setSeen] = useState(activeDraft)
  if (activeDraft !== seen) {
    setSeen(activeDraft)
    const landed = activeDraft
      ? sent.current.findIndex((next) => sameRecipeDraft(activeDraft, next))
      : -1
    if (landed >= 0) {
      sent.current = sent.current.slice(landed + 1)
    } else {
      sent.current = []
      setDraft(activeDraft)
      setSelected(null)
    }
  }

  const latest = useRef(draft)
  latest.current = draft
  const inFlight = useRef(false)
  const queued = useRef<RecipeDraft | null>(null)
  const send = (next: RecipeDraft) => {
    sent.current = [...sent.current, next]
    const editing = commands.onRecipeEdit(next)
    if (!editing) return
    inFlight.current = true
    void editing.finally(() => {
      inFlight.current = false
      const waiting = queued.current
      queued.current = null
      if (waiting) send(waiting)
    })
  }
  const edit = (next: RecipeDraft) => {
    setDraft(next)
    latest.current = next
    if (inFlight.current) queued.current = next
    else send(next)
  }

  const pick = useRecipePickValue()
  const cancelPick = () => setRecipePick(null)
  // A pick belongs to the recipe that asked: it ends with the section, or
  // when the page no longer shows a recipe.
  useEffect(() => {
    if (!draft) setRecipePick(null)
  }, [draft])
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
    startPick: () =>
      setRecipePick({
        onPick: (u, v) => {
          setRecipePick(null)
          const source = commands.onRecipeSample(u, v)
          const current = latest.current
          if (!source || !current) return
          const next = addRecipePoint(current, source)
          if (next === current) return
          edit(next)
          setSelected(next.points.length - 1)
        },
      }),
    cancelPick,
  }
}
