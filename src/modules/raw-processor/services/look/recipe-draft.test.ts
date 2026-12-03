import {
  displaySrgbToOklch,
  parseRecipeDocument,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import {
  testActiveLook,
  testRecipeActiveLook,
} from '../../test-support/builders'
import type { RecipeDraft } from './recipe-draft'
import {
  addRecipePoint,
  RECIPE_POINT_LIMIT,
  recipeDraftOf,
  recipeRequest,
  removeRecipePoint,
  renameRecipe,
  setRecipeTarget,
} from './recipe-draft'

const empty: RecipeDraft = { title: 'Warm/skin', size: 33, points: [] }

describe('an authored recipe', () => {
  it('writes its document as a .json recipe source named for it', () => {
    const draft = addRecipePoint(empty, [0.71234567, 0.5, 0.25])
    const request = recipeRequest(draft)
    expect(request.filename).toBe('Warm-skin.json')
    expect(request.format).toBe('recipe')
    const read = parseRecipeDocument(new TextDecoder().decode(request.bytes))
    expect(read).toEqual({
      ok: true,
      recipe: {
        title: 'Warm/skin',
        size: 33,
        params: { controlPoints: draft.points },
      },
    })
    // A picked color is authored to six decimals.
    expect(draft.points[0]).toEqual({
      source: [0.712346, 0.5, 0.25],
      target: [0.712346, 0.5, 0.25],
    })
  })

  it('adds up to the operator limit, removes a point, and keeps a name a blank would erase', () => {
    let draft: RecipeDraft = empty
    for (let i = 0; i < RECIPE_POINT_LIMIT + 1; i++)
      draft = addRecipePoint(draft, [i / 1000, 0, 0])
    expect(draft.points).toHaveLength(RECIPE_POINT_LIMIT)
    expect(removeRecipePoint(draft, 0).points[0].source).toEqual([0.001, 0, 0])
    expect(renameRecipe(draft, '  ').title).toBe('Warm/skin')
    expect(renameRecipe(draft, ' Cool ').title).toBe('Cool')
  })

  it('moves a target in OKLCH, fitting one outside sRGB by its chroma', () => {
    const draft = addRecipePoint(empty, [0.5, 0.5, 0.5])
    const moved = setRecipeTarget(draft, 0, { l: 0.7, c: 0.5, h: 150 })
    const { target, source } = moved.points[0]
    expect(source).toEqual([0.5, 0.5, 0.5])
    for (const value of target) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
    const got = displaySrgbToOklch(target)
    expect(got.l).toBeCloseTo(0.7, 3)
    expect(got.h).toBeCloseTo(150, 0)
  })

  it('reads the recipe a recipe look is, and none from a table look', () => {
    expect(recipeDraftOf(testActiveLook())).toBeNull()
    expect(recipeDraftOf(null)).toBeNull()
  })

  it('keeps the values of a point it does not touch, so a rename writes the same look', () => {
    const exact = [64 / 255, 128 / 255, 1 / 3] as const
    const draft = recipeDraftOf(
      testRecipeActiveLook({ points: [{ source: exact, target: exact }] }),
    )!
    const renamed = recipeRequest(renameRecipe(draft, 'Renamed'))
    const read = parseRecipeDocument(new TextDecoder().decode(renamed.bytes))
    if (!read.ok) throw new Error(read.issues[0])
    expect(read.recipe.params.controlPoints).toEqual([
      { source: exact, target: exact },
    ])
  })
})
