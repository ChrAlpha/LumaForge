import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { setRecipePick } from '../state/recipe-pick.atoms'
import { createTestDecodedImage } from '../test-support/builders'
import { RecipePickLayer } from './RecipePickLayer'

/** A stage frame whose photo fills a 400x300 surface. */
function stageFrame() {
  const frame = document.createElement('div')
  const surface = document.createElement('div')
  surface.setAttribute('data-raw-pick-surface', '')
  frame.append(surface)
  document.body.append(frame)
  const box = { x: 0, y: 0, left: 0, top: 0, width: 400, height: 300 }
  frame.getBoundingClientRect = () => ({
    ...box,
    right: 400,
    bottom: 300,
    toJSON: () => box,
  })
  surface.getBoundingClientRect = frame.getBoundingClientRect
  onTestFinished(() => frame.remove())
  return frame
}

describe('the pick on the desktop stage', () => {
  it('takes focus as a point on the photo that the arrow keys move and Enter picks', () => {
    const onPick = vi.fn()
    const frame = stageFrame()
    const image = {
      current: createTestDecodedImage({ width: 400, height: 300 }),
    }
    act(() => setRecipePick({ onPick }))
    onTestFinished(() => setRecipePick(null))
    render(<RecipePickLayer target={frame} decodedImageRef={image} />)
    const point = screen.getByRole('button', {
      name: /Point on the photo, 50% across and 50% down/,
    })
    expect(point).toHaveFocus()
    for (let i = 0; i < 5; i++) fireEvent.keyDown(point, { key: 'ArrowRight' })
    fireEvent.keyDown(point, { key: 'ArrowDown', shiftKey: true })
    expect(point).toHaveAccessibleName(/55% across and 60% down/)
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(
      expect.closeTo(0.55, 6),
      expect.closeTo(0.6, 6),
    )
  })

  it('answers a click with the point under it, and nothing in the bars beside the photo', () => {
    const onPick = vi.fn()
    const frame = stageFrame()
    // A 3:2 frame in the 4:3 surface: bars above and below.
    const image = {
      current: createTestDecodedImage({ width: 600, height: 400 }),
    }
    act(() => setRecipePick({ onPick }))
    onTestFinished(() => setRecipePick(null))
    render(<RecipePickLayer target={frame} decodedImageRef={image} />)
    const layer = document.querySelector('[data-raw-recipe-pick]')!
    fireEvent.click(layer, { clientX: 200, clientY: 10 })
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.click(layer, { clientX: 100, clientY: 150 })
    expect(onPick).toHaveBeenCalledWith(0.25, 0.5)
  })
})
