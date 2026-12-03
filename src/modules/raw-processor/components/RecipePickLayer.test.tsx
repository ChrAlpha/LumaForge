import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { setRecipePick } from '../state/recipe-pick.atoms'
import { createTestDecodedFrame } from '../test-support/builders'
import { RecipePickLayer } from './RecipePickLayer'

/** Animation frames the test runs one at a time. */
function stubFrames() {
  const waiting: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    waiting.push(callback),
  )
  vi.stubGlobal('cancelAnimationFrame', () => {})
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  return () =>
    act(() => {
      for (const callback of waiting.splice(0)) callback(0)
    })
}

/** A stage frame and the surface that draws its photo, both at `size`. */
function stageFrame(size = { width: 400, height: 300 }, drawn = true) {
  const frame = document.createElement('div')
  const surface = document.createElement('div')
  surface.setAttribute('data-raw-pick-surface', '')
  if (drawn) frame.append(surface)
  document.body.append(frame)
  const resize = (next: { width: number; height: number }) => {
    const box = { x: 0, y: 0, left: 0, top: 0, ...next }
    const rect = () => ({
      ...box,
      right: next.width,
      bottom: next.height,
      toJSON: () => box,
    })
    frame.getBoundingClientRect = rect
    surface.getBoundingClientRect = rect
  }
  resize(size)
  onTestFinished(() => frame.remove())
  return { frame, resize, draw: () => frame.append(surface) }
}

function armPick() {
  const onPick = vi.fn()
  act(() => setRecipePick({ onPick }))
  onTestFinished(() => setRecipePick(null))
  return onPick
}

const marker = () =>
  document.querySelector<HTMLElement>('[data-raw-recipe-pick-point]')

describe('the pick on the desktop stage', () => {
  it('takes focus as a point on the photo that the arrow keys move and Enter picks', () => {
    stubFrames()
    const onPick = armPick()
    const { frame } = stageFrame()
    render(
      <RecipePickLayer
        target={frame}
        frame={createTestDecodedFrame()}
        touch={false}
      />,
    )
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

  it('keeps the point it marks where the photo is after the stage resizes', () => {
    const nextFrame = stubFrames()
    const onPick = armPick()
    const stage = stageFrame()
    render(
      <RecipePickLayer
        target={stage.frame}
        frame={createTestDecodedFrame()}
        touch={false}
      />,
    )
    const point = screen.getByRole('button', { name: /Point on the photo/ })
    expect(marker()).toHaveStyle({ left: '200px', top: '150px' })
    // Wider: the 4:3 photo stays 400 wide, centered in an 800 stage.
    stage.resize({ width: 800, height: 300 })
    nextFrame()
    fireEvent.keyDown(point, { key: 'ArrowRight' })
    expect(marker()).toHaveStyle({ left: '404px', top: '150px' })
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(expect.closeTo(0.51, 6), 0.5)
  })

  it('brings the marker to the photo before Enter picks, once the photo moved since it was drawn', () => {
    stubFrames()
    const onPick = armPick()
    const stage = stageFrame()
    render(
      <RecipePickLayer
        target={stage.frame}
        frame={createTestDecodedFrame()}
        touch={false}
      />,
    )
    const point = screen.getByRole('button', { name: /Point on the photo/ })
    // The stage resizes before the next frame draws the marker again.
    stage.resize({ width: 800, height: 300 })
    expect(marker()).toHaveStyle({ left: '200px', top: '150px' })
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).not.toHaveBeenCalled()
    expect(marker()).toHaveStyle({ left: '400px', top: '150px' })
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(0.5, 0.5)
  })

  it('waits for the photo: no point and no pick before a frame shows', () => {
    stubFrames()
    const onPick = armPick()
    const { frame } = stageFrame()
    const view = render(
      <RecipePickLayer target={frame} frame={null} touch={false} />,
    )
    const point = screen.getByRole('button', { name: /Point on the photo/ })
    expect(point).toHaveFocus()
    expect(marker()).toBeNull()
    fireEvent.keyDown(point, { key: 'Enter' })
    fireEvent.click(point, { clientX: 200, clientY: 150 })
    expect(onPick).not.toHaveBeenCalled()

    view.rerender(
      <RecipePickLayer
        target={frame}
        frame={createTestDecodedFrame()}
        touch={false}
      />,
    )
    expect(marker()).toHaveStyle({ left: '200px', top: '150px' })
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(0.5, 0.5)
  })

  it('follows a surface that starts drawing after the frame shows, as the CPU canvas does', () => {
    const nextFrame = stubFrames()
    const onPick = armPick()
    const stage = stageFrame(undefined, false)
    render(
      <RecipePickLayer
        target={stage.frame}
        frame={createTestDecodedFrame()}
        touch={false}
      />,
    )
    const point = screen.getByRole('button', { name: /Point on the photo/ })
    expect(marker()).toBeNull()
    stage.draw()
    nextFrame()
    expect(marker()).toHaveStyle({ left: '200px', top: '150px' })
    fireEvent.keyDown(point, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(0.5, 0.5)
  })

  it("keeps the stage's own gestures from a pick on the photo", () => {
    stubFrames()
    armPick()
    const { frame } = stageFrame()
    const gesture = vi.fn()
    frame.addEventListener('pointerdown', gesture)
    frame.addEventListener('contextmenu', gesture)
    render(
      <RecipePickLayer target={frame} frame={createTestDecodedFrame()} touch />,
    )
    const layer = document.querySelector('[data-raw-recipe-pick]')!
    expect(layer).toHaveTextContent('Tap the photo to add its color.')
    expect(layer).toHaveClass('touch-none')
    frame.addEventListener('wheel', gesture)
    fireEvent.pointerDown(layer)
    fireEvent.contextMenu(layer)
    const wheel = new WheelEvent('wheel', {
      deltaY: -40,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    layer.dispatchEvent(wheel)
    expect(gesture).not.toHaveBeenCalled()
    // Nor does the browser zoom the page.
    expect(wheel.defaultPrevented).toBe(true)
  })

  it('answers a click with the point under it, and nothing in the bars beside the photo', () => {
    stubFrames()
    const onPick = armPick()
    const { frame } = stageFrame()
    // A 3:2 frame in the 4:3 surface: bars above and below.
    render(
      <RecipePickLayer
        target={frame}
        frame={createTestDecodedFrame({ width: 600, height: 400 })}
        touch={false}
      />,
    )
    const layer = document.querySelector('[data-raw-recipe-pick]')!
    fireEvent.click(layer, { clientX: 200, clientY: 10 })
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.click(layer, { clientX: 100, clientY: 150 })
    expect(onPick).toHaveBeenCalledWith(0.25, 0.5)
  })
})
