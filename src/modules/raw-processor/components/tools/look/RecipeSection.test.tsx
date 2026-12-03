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
      'Click the photo to add its color. Esc cancels.',
    )
    // The stage answers the pick with the point under the click.
    act(() => getRecipePick()!.onPick(0.25, 0.75))
    expect(onRecipeSample).toHaveBeenCalledWith(0.25, 0.75)
    expect(getRecipePick()).toBeNull()
    expect(points()).toBe(1)
    expect(onRecipeEdit).toHaveBeenLastCalledWith({
      title: 'New recipe',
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

  it('resolves one edit at a time, the newest waiting, and keeps the draft when an older edit lands after a newer was sent', async () => {
    const { onRecipeEdit, pending } = renderRecipe({
      activeLook: testRecipeActiveLook({
        points: [{ source: picked, target: picked }],
      }),
    })
    fireEvent.click(
      document.querySelector('[data-raw-look-recipe-point="0"] button')!,
    )
    const lightness = screen.getByRole('slider', { name: 'Lightness' })
    fireEvent.keyDown(lightness, { key: 'ArrowRight' })
    fireEvent.keyDown(lightness, { key: 'ArrowRight' })
    fireEvent.keyDown(lightness, { key: 'End' })
    // One in flight; the newest of the other two waits.
    expect(onRecipeEdit).toHaveBeenCalledTimes(1)
    const newest = lightness.getAttribute('aria-valuenow')
    await pending[0].land({ late: true })
    expect(onRecipeEdit).toHaveBeenCalledTimes(2)
    // The first edit, seen after the newest was sent, does not take the
    // draft back, nor the point the user is editing.
    const slider = () => screen.getByRole('slider', { name: 'Lightness' })
    expect(slider()).toHaveAttribute('aria-valuenow', newest)
    await pending[1].land()
    expect(slider()).toHaveAttribute('aria-valuenow', newest)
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

  it('renames the recipe on Enter and removes a point', async () => {
    const { onRecipeEdit } = renderRecipe({
      activeLook: testRecipeActiveLook({
        points: [{ source: picked, target: picked }],
      }),
    })
    const name = screen.getByDisplayValue('New recipe')
    fireEvent.change(name, { target: { value: 'Warm' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(onRecipeEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Warm' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove point 1' }))
    expect(points()).toBe(0)
  })
})
