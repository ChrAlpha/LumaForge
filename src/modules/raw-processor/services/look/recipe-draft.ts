import type {
  Oklch,
  RecipeControlPoint,
  RecipeRgb,
} from '@lumaforge/luma-color-runtime'
import {
  displaySrgbToOklch,
  oklchToDisplaySrgb,
  RECIPE_RBF_DEFAULT_SIZE,
  RECIPE_RBF_MAX_POINTS,
  recipeDocumentValue,
  writeRecipeDocument,
} from '@lumaforge/luma-color-runtime'

import type { IngestRequest } from '~/lib/looks/look-engine'

import type { ActiveLook } from '../../model/active-look'

/** A recipe as the page authors it: its name and its control points, at the default grid. */
export interface RecipeDraft {
  readonly title: string
  readonly points: readonly RecipeControlPoint[]
}

export const NEW_RECIPE_TITLE = 'New recipe'
export const RECIPE_POINT_LIMIT = RECIPE_RBF_MAX_POINTS

/** The recipe the active look is, when it is one. */
export function recipeDraftOf(active: ActiveLook | null): RecipeDraft | null {
  if (active?.state.kind !== 'look') return null
  const { operator } = active.state.look
  if (operator.kind !== 'recipe-rbf') return null
  return { title: active.title, points: operator.params.controlPoints }
}

/**
 * The document a draft writes and the source the look engine resolves it
 * from: a `.json` recipe named for its title, at the default grid.
 */
export function recipeRequest(draft: RecipeDraft): IngestRequest {
  const text = writeRecipeDocument({
    title: draft.title,
    size: RECIPE_RBF_DEFAULT_SIZE,
    params: { controlPoints: draft.points },
  })
  return {
    bytes: new TextEncoder().encode(text),
    // The source records a base name.
    filename: `${draft.title.replaceAll(/[/\\]/g, '-')}.json`,
    format: 'recipe',
  }
}

function rounded(rgb: ArrayLike<number>): RecipeRgb {
  return [
    recipeDocumentValue(rgb[0]),
    recipeDocumentValue(rgb[1]),
    recipeDocumentValue(rgb[2]),
  ]
}

/** A point picked at `source`: its target starts where it is. */
export function addRecipePoint(
  draft: RecipeDraft,
  source: ArrayLike<number>,
): RecipeDraft {
  if (draft.points.length >= RECIPE_POINT_LIMIT) return draft
  const color = rounded(source)
  return {
    ...draft,
    points: [...draft.points, { source: color, target: color }],
  }
}

export function removeRecipePoint(
  draft: RecipeDraft,
  index: number,
): RecipeDraft {
  return { ...draft, points: draft.points.filter((_, at) => at !== index) }
}

/** A recipe keeps a name: a blank one leaves it as it was. */
export function renameRecipe(draft: RecipeDraft, title: string): RecipeDraft {
  const named = title.trim()
  return named ? { ...draft, title: named } : draft
}

/** A point's target as the editor's sliders show it. */
export function recipeTargetOklch(point: RecipeControlPoint): Oklch {
  return displaySrgbToOklch(point.target)
}

/**
 * Move a point's target to an OKLCH color; one outside sRGB keeps its
 * lightness and hue and takes the largest chroma sRGB holds there, never
 * less than the target already holds when only its chroma moves.
 */
export function setRecipeTarget(
  draft: RecipeDraft,
  index: number,
  target: Oklch,
): RecipeDraft {
  return {
    ...draft,
    points: draft.points.map((point, at) => {
      if (at !== index) return point
      const current = recipeTargetOklch(point)
      const held =
        current.l === target.l && current.h === target.h ? current.c : undefined
      return { ...point, target: rounded(oklchToDisplaySrgb(target, held)) }
    }),
  }
}

/** Whether two drafts write the same document. */
export function sameRecipeDraft(a: RecipeDraft, b: RecipeDraft): boolean {
  return (
    a.title === b.title &&
    a.points.length === b.points.length &&
    a.points.every(
      (point, index) =>
        point.source.every((v, c) => v === b.points[index].source[c]) &&
        point.target.every((v, c) => v === b.points[index].target[c]),
    )
  )
}
