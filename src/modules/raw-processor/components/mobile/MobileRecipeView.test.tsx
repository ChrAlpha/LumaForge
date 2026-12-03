import type { RecipeRgb } from '@lumaforge/luma-color-runtime'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '~/test/resize-observer'

import {
  lookContractState,
  lookPageState,
} from '../../services/look/active-look'
import { setLookSettling } from '../../state/look-settling.atoms'
import { getRecipePick } from '../../state/recipe-pick.atoms'
import { getActiveLook, setActiveLook } from '../../state/workflow.atoms'
import { testRecipeActiveLook } from '../../test-support/builders'
import { renderInToolProviders } from '../raw-tool-surface.fixture'
import { mobileLookControlsFixture } from './mobile-look-controls.fixture'
import type { MobileLookView } from './mobile-stage-layout'
import type { LookImportArm, MobileLookControls } from './MobileLookDeck'
import { MobileLookDeck } from './MobileLookDeck'
import { MobileLookPage } from './MobileLookPage'

beforeEach(() => stubResizeObserver())

const picked: RecipeRgb = [0.4, 0.3, 0.2]

/** Look controls over the recipe the store holds, edits landing on it. */
function recipeControls(overrides: Partial<MobileLookControls> = {}) {
  const recipe = testRecipeActiveLook()
  const onRecipeEdit = vi.fn(async (draft) => {
    setActiveLook(
      testRecipeActiveLook({ title: draft.title, points: draft.points }),
    )
    return true
  })
  return {
    recipe,
    controls: mobileLookControlsFixture({
      page: lookPageState(recipe),
      lookContract: lookContractState(recipe),
      onRecipeEdit,
      onRecipeSample: vi.fn(() => picked),
      ...overrides,
    }),
    onRecipeEdit,
  }
}

function Deck(props: {
  controls: MobileLookControls
  initialView?: MobileLookView
  onViewChange?: (view: MobileLookView) => void
}) {
  const [view, setView] = useState<MobileLookView>(props.initialView ?? 'strip')
  const importArm = useRef<LookImportArm | null>(null)
  return (
    <MobileLookDeck
      look={props.controls}
      onOpenLooks={vi.fn()}
      view={view}
      onViewChange={(next) => {
        props.onViewChange?.(next)
        setView(next)
      }}
      importArm={importArm}
    />
  )
}

const recipeView = () => document.querySelector('[data-mobile-look-recipe]')

describe("the phone's recipe view", () => {
  it('opens from the strip once New recipe lands', async () => {
    const onRecipeStart = vi.fn(async () => {
      setActiveLook(testRecipeActiveLook())
      return true
    })
    const onViewChange = vi.fn()
    const { controls } = recipeControls({ page: null, onRecipeStart })
    renderInToolProviders(
      <Deck controls={controls} onViewChange={onViewChange} />,
      { hasImage: true },
    )
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Looks' })).getByRole(
          'button',
          { name: 'New recipe' },
        ),
      )
    })
    expect(onRecipeStart).toHaveBeenCalledOnce()
    expect(onViewChange).toHaveBeenCalledWith('recipe')
  })

  it('opens from the footer of a recipe look, and goes back to the strip', () => {
    const { controls } = recipeControls()
    renderInToolProviders(<Deck controls={controls} />, {
      hasImage: true,
      activeLook: testRecipeActiveLook(),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Edit recipe' }))
    expect(recipeView()).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to looks' }))
    expect(recipeView()).toBeNull()
  })

  it('goes back to the strip once the look is no longer a recipe', () => {
    const { controls } = recipeControls()
    const view = renderInToolProviders(
      <Deck controls={controls} initialView="recipe" />,
      { hasImage: true, activeLook: testRecipeActiveLook() },
    )
    expect(recipeView()).not.toBeNull()
    view.rerender(
      <Deck
        controls={mobileLookControlsFixture({ lookTitle: 'Warm Fade' })}
        initialView="recipe"
      />,
    )
    expect(recipeView()).toBeNull()
  })

  it('picks a color from the photo and moves its target', async () => {
    const { controls, onRecipeEdit } = recipeControls()
    renderInToolProviders(<Deck controls={controls} initialView="recipe" />, {
      hasImage: true,
      activeLook: testRecipeActiveLook(),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Pick from photo' }))
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tap the photo to add its color.',
    )
    await act(async () => getRecipePick()!.onPick(0.5, 0.5))
    expect(onRecipeEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        points: [{ source: picked, target: picked }],
      }),
    )
    const lightness = screen.getByRole('slider', { name: 'Lightness' })
    await act(async () => fireEvent.keyDown(lightness, { key: 'ArrowRight' }))
    const moved = onRecipeEdit.mock.calls.at(-1)![0].points[0]
    expect(moved.source).toEqual(picked)
    expect(moved.target).not.toEqual(picked)
    fireEvent.click(screen.getByRole('button', { name: 'Remove point 1' }))
    expect(onRecipeEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ points: [] }),
    )
  })

  it('says why Pick is off before a photo opens', () => {
    const { controls } = recipeControls()
    renderInToolProviders(<Deck controls={controls} initialView="recipe" />, {
      hasImage: false,
      activeLook: testRecipeActiveLook(),
    })
    expect(
      screen.getByRole('button', { name: 'Pick from photo' }),
    ).toBeDisabled()
    expect(screen.getByText('Open a RAW to pick colors from it.')).toBeTruthy()
  })
})

describe("the phone's recipe view and footer while an edit resolves", () => {
  it.each(['recipe-edit', 'keep'] as const)(
    'waits, opened while a %s made before it settles, and edits once it does',
    (settling) => {
      const { controls } = recipeControls()
      act(() => setLookSettling(settling))
      renderInToolProviders(<Deck controls={controls} initialView="recipe" />, {
        hasImage: true,
        activeLook: testRecipeActiveLook(),
      })
      const name = screen.getByDisplayValue('New recipe')
      const pick = () => screen.getByRole('button', { name: 'Pick from photo' })
      expect(name).toBeDisabled()
      expect(pick()).toBeDisabled()
      act(() => setLookSettling(null))
      expect(name).toBeEnabled()
      expect(pick()).toBeEnabled()
    },
  )

  it("holds the footer's Keep while an edit resolves", () => {
    const changed = testRecipeActiveLook({ title: 'Changed' })
    renderInToolProviders(
      <Deck
        controls={mobileLookControlsFixture({
          page: { ...lookPageState(changed), standing: 'changed' },
          lookContract: lookContractState(changed),
        })}
      />,
      { hasImage: true, activeLook: changed },
    )
    const keep = document.querySelector<HTMLButtonElement>(
      '[data-mobile-look-keep]',
    )!
    act(() => setLookSettling('recipe-edit'))
    expect(keep).toBeDisabled()
    act(() => setLookSettling(null))
    expect(keep).toBeEnabled()
  })

  it('drops a New recipe still on its way when Original is chosen after it', async () => {
    let land: (landed: boolean) => void = () => {}
    const onRecipeStart = vi.fn(
      () => new Promise<boolean>((resolve) => (land = resolve)),
    )
    const onLookClear = vi.fn()
    const onViewChange = vi.fn()
    renderInToolProviders(
      <Deck
        controls={mobileLookControlsFixture({ onRecipeStart, onLookClear })}
        onViewChange={onViewChange}
      />,
      { hasImage: true },
    )
    const strip = within(screen.getByRole('group', { name: 'Looks' }))
    fireEvent.click(strip.getByRole('button', { name: 'New recipe' }))
    fireEvent.click(strip.getByRole('button', { name: 'Original' }))
    expect(onLookClear).toHaveBeenCalledOnce()
    // Clear superseded it: it lands nothing, and the view stays.
    await act(async () => land(false))
    expect(onViewChange).not.toHaveBeenCalledWith('recipe')
  })
})

describe("the phone's look page for a recipe", () => {
  it('edits the recipe in the deck, and waits to keep while an edit resolves', () => {
    const changed = testRecipeActiveLook({ title: 'Changed' })
    const onEditRecipe = vi.fn()
    renderInToolProviders(
      <MobileLookPage
        look={mobileLookControlsFixture({ page: lookPageState(changed) })}
        onChangeContract={vi.fn()}
        onEditRecipe={onEditRecipe}
      />,
      { activeLook: changed },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit recipe' }))
    expect(onEditRecipe).toHaveBeenCalledOnce()
    const keep = screen.getByRole('button', { name: /^Keep/ })
    act(() => setLookSettling('recipe-edit'))
    expect(keep).toBeDisabled()
    act(() => setLookSettling(null))
    expect(keep).toBeEnabled()
    expect(getActiveLook()?.title).toBe('Changed')
  })
})
