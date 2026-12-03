import { useEffect, useLayoutEffect, useRef } from 'react'

import { useI18n } from '~/lib/i18n'

import { useRawWorkflowContext } from '../components/RawWorkflowContext'
import { handLostFocusTo } from '../components/shared/focus-handoff'
import { RECIPE_POINT_LIMIT } from '../services/look/recipe-draft'
import type { RecipeEditorView } from './useRecipeEditor'

/** Why the stage cannot be picked from now, or null. */
export function useRecipePickReason(
  points: number,
  disabled: boolean,
): string | null {
  const { t } = useI18n()
  const { hasImage, transform } = useRawWorkflowContext()
  if (disabled) return t('raw.look.held')
  if (!hasImage) return t('raw.look.recipe.noPhoto')
  if (transform?.active || transform?.showOverlay)
    return t('raw.look.recipe.transform')
  if (points >= RECIPE_POINT_LIMIT)
    return t('raw.look.recipe.limit', { count: RECIPE_POINT_LIMIT })
  return null
}

/**
 * A recipe editor's Pick control, the same on every surface: a pick the
 * stage waits on ends once picking is off and is asked again when it
 * answers, Escape ends it, and focus comes back to Pick when the stage
 * gives it up.
 */
export function useRecipePickControl(
  editor: RecipeEditorView,
  reason: string | null,
) {
  const pickable = useRef(reason === null)
  pickable.current = reason === null
  const { picking, cancelPick, startPick } = editor
  useEffect(() => {
    if (picking && reason !== null) cancelPick()
  }, [picking, reason, cancelPick])
  const pickRef = useRef<HTMLButtonElement>(null)
  const wasPicking = useRef(picking)
  useLayoutEffect(() => {
    if (wasPicking.current && !picking) handLostFocusTo(pickRef.current)
    wasPicking.current = picking
  }, [picking])
  useEffect(() => {
    if (!picking) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancelPick()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking, cancelPick])
  return { pickRef, startPick: () => startPick(() => pickable.current) }
}
