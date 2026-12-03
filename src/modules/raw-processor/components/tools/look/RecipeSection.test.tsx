import type { RecipeRgb } from '@lumaforge/luma-color-runtime'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '~/test/resize-observer'

import type { RecipeDraft } from '../../../services/look/recipe-draft'
import { getRecipePick } from '../../../state/recipe-pick.atoms'
import { setActiveLook } from '../../../state/workflow.atoms'
import { testRecipeActiveLook } from '../../../test-support/builders'
import { renderRawToolSurface } from '../../raw-tool-surface.fixture'

beforeEach(() => stubResizeObserver())

const section = () =>
  document.querySelector<HTMLElement>('[data-raw-look-recipe]')
const action = (name: string) =>
  document.querySelector<HTMLButtonElement>(
    `[data-raw-look-recipe-action="${name}"]`,
  )
const points = () =>
  document.querySelectorAll('[data-raw-look-recipe-point]').length

/**
 * Edits the test lands on the page in its own order. A late landing
 * settles the edit before the page shows its look, as a render scheduled
 * after the resolve does: the next edit is sent in between.
 */
function edits() {
  const pending: Array<{
    draft: RecipeDraft
    land: (options?: { late?: boolean }) => Promise<void>
    refuse: () => Promise<void>
  }> = []
  const onRecipeEdit = vi.fn(
    (draft: RecipeDraft) =>
      new Promise<boolean>((resolve) => {
        const show = () =>
          setActiveLook(
            testRecipeActiveLook({ title: draft.title, points: draft.points }),
          )
        pending.push({
          draft,
          refuse: async () => {
            await act(async () => resolve(false))
          },
          land: async ({ late = false } = {}) => {
            await act(async () => {
              if (!late) show()
              resolve(true)
            })
            if (late) await act(async () => show())
          },
        })
      }),
  )
  return { onRecipeEdit, pending }
}

const picked: RecipeRgb = [0.4, 0.3, 0.2]

function renderRecipe(props: Parameters<typeof renderRawToolSurface>[0] = {}) {
  const fake = edits()
  const onRecipeSample = vi.fn(() => picked)
  const view = renderRawToolSurface({
    activeLook: testRecipeActiveLook(),
    hasImage: true,
    onRecipeEdit: fake.onRecipeEdit,
    onRecipeSample,
    ...props,
  })
  return { ...fake, onRecipeSample, view }
}

describe('the Recipe section', () => {
  it('is on the look card only for a recipe', () => {
    renderRawToolSurface({ lookTitle: 'Warm Fade', hasImage: true })
    expect(section()).toBeNull()
  })

  it('picks a color on the photo into a selected point, whose target starts at it', async () => {
    const { onRecipeEdit, onRecipeSample, pending } = renderRecipe()
    expect(screen.getByText('No points yet.')).toBeTruthy()
    fireEvent.click(action('pick')!)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Click the photo, or move the point with the arrow keys and press Enter, to add its color. Esc cancels.',
    )
    // The stage answers the pick with the point under the click.
    act(() => getRecipePick()!.onPick(0.25, 0.75))
    expect(onRecipeSample).toHaveBeenCalledWith(0.25, 0.75)
    expect(getRecipePick()).toBeNull()
    expect(points()).toBe(1)
    expect(onRecipeEdit).toHaveBeenLastCalledWith({
      title: 'New recipe',
      size: 33,
      points: [{ source: picked, target: picked }],
    })
    await pending[0].land()
    expect(document.querySelector('[data-raw-look-recipe-target]')).toBeTruthy()
    expect(screen.getByRole('slider', { name: 'Lightness' })).toBeTruthy()
  })

  it('lets a pick go on Escape, and says why it cannot pick', () => {
    renderRecipe()
    fireEvent.click(action('pick')!)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(getRecipePick()).toBeNull()
    expect(action('pick')).toBeTruthy()
  })

  it.each([
    {
      facts: { hasImage: false },
      reason: 'Open a RAW to pick colors from it.',
    },
    {
      facts: {
        transform: { active: true, showOverlay: true } as never,
      },
      reason: 'Colors cannot be picked while a Transform is applied.',
    },
  ])('refuses a pick: $reason', ({ facts, reason }) => {
    renderRecipe(facts)
    expect(action('pick')).toBeDisabled()
    expect(screen.getByText(reason)).toBeTruthy()
  })

  it('keeps the draft when an older edit lands after a newer was sent, and goes back to the page when the newest does not land', async () => {
    const { onRecipeEdit, pending } = renderRecipe({
      activeLook: testRecipeActiveLook({
        points: [{ source: picked, target: picked }],
      }),
    })
    fireEvent.click(
      document.querySelector('[data-raw-look-recipe-point="0"] button')!,
    )
    const slider = () => screen.getByRole('slider', { name: 'Lightness' })
    const resting = slider().getAttribute('aria-valuenow')
    fireEvent.keyDown(slider(), { key: 'ArrowRight' })
    fireEvent.keyDown(slider(), { key: 'End' })
    // Each edit goes to the page; the page resolves them one at a time.
    expect(onRecipeEdit).toHaveBeenCalledTimes(2)
    const newest = slider().getAttribute('aria-valuenow')
    // The first edit is seen after the newest was sent: it does not take
    // the draft back, nor the point the user is editing.
    await pending[0].land({ late: true })
    expect(slider()).toHaveAttribute('aria-valuenow', newest)
    await pending[1].land()
    expect(slider()).toHaveAttribute('aria-valuenow', newest)

    // An edit that does not land: the draft is the page's recipe again.
    fireEvent.keyDown(slider(), { key: 'Home' })
    await pending[2].refuse()
    expect(slider()).toHaveAttribute('aria-valuenow', newest)
    expect(resting).not.toBe(newest)
  })

  it('ends a pick when the page shows another recipe, the same document included, or picking turns off', () => {
    const recipe = testRecipeActiveLook()
    const { view } = renderRecipe({ activeLook: recipe })
    fireEvent.click(action('pick')!)
    // Marked kept, the page shows the same recipe: the pick waits on.
    act(() =>
      setActiveLook({
        ...recipe,
        libraryId: 'f'.repeat(64),
        keptSource: 'e'.repeat(64),
      }),
    )
    expect(getRecipePick()).not.toBeNull()
    act(() => setActiveLook(testRecipeActiveLook({ title: 'Other' })))
    expect(getRecipePick()).toBeNull()

    // New recipe over an empty one: the same document, another recipe.
    act(() => setActiveLook(recipe))
    fireEvent.click(action('pick')!)
    act(() => setActiveLook(testRecipeActiveLook()))
    expect(getRecipePick()).toBeNull()

    act(() => setActiveLook(recipe))
    fireEvent.click(action('pick')!)
    expect(getRecipePick()).not.toBeNull()
    // The photo goes before the click.
    view.rerender({ activeLook: recipe, hasImage: false })
    expect(getRecipePick()).toBeNull()
  })

  it('puts the name back for a blank one, and changes nothing for the same one', () => {
    const { onRecipeEdit } = renderRecipe()
    const name = screen.getByDisplayValue('New recipe')
    fireEvent.change(name, { target: { value: '  ' } })
    expect(name).toHaveValue('  ')
    fireEvent.blur(name)
    expect(name).toHaveValue('New recipe')
    fireEvent.change(name, { target: { value: 'New recipe ' } })
    fireEvent.blur(name)
    expect(onRecipeEdit).not.toHaveBeenCalled()
  })

  it('holds its controls, point choice included, while an export holds the preview', () => {
    renderRecipe({
      activeLook: testRecipeActiveLook({
        points: [{ source: picked, target: picked }],
      }),
      previewSuspended: true,
    })
    const choose = document.querySelector<HTMLButtonElement>(
      '[data-raw-look-recipe-point="0"] button[aria-pressed]',
    )
    expect(choose).toBeDisabled()
    expect(screen.getByDisplayValue('New recipe')).toBeDisabled()
    expect(action('pick')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Remove point 1' }),
    ).toBeDisabled()
  })

  it('follows the page when another recipe takes it', async () => {
    const { pending } = renderRecipe()
    fireEvent.click(action('pick')!)
    act(() => getRecipePick()!.onPick(0.5, 0.5))
    await pending[0].land()
    expect(points()).toBe(1)
    act(() => setActiveLook(testRecipeActiveLook({ title: 'Other' })))
    expect(points()).toBe(0)
    expect(screen.getByDisplayValue('Other')).toBeTruthy()
  })

  it('renames the recipe as the name is typed, and removes a point', async () => {
    const { onRecipeEdit } = renderRecipe({
      activeLook: testRecipeActiveLook({
        points: [{ source: picked, target: picked }],
      }),
    })
    const name = screen.getByDisplayValue('New recipe')
    fireEvent.change(name, { target: { value: 'Warm' } })
    expect(onRecipeEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Warm' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove point 1' }))
    expect(points()).toBe(0)
  })
})
