import { describe, expect, it } from 'vitest'

import { aspectFitBox } from './aspect-fit'

describe('aspectFitBox', () => {
  it('fits a landscape source to the width of a portrait container', () => {
    expect(
      aspectFitBox({ width: 300, height: 600 }, { width: 400, height: 300 }),
    ).toEqual({ width: 300, height: 225 })
  })

  it('fits a portrait source to the height of a landscape container', () => {
    expect(
      aspectFitBox({ width: 800, height: 400 }, { width: 300, height: 400 }),
    ).toEqual({ width: 300, height: 400 })
  })

  it('fills a container with the same aspect ratio', () => {
    expect(
      aspectFitBox({ width: 800, height: 600 }, { width: 400, height: 300 }),
    ).toEqual({ width: 800, height: 600 })
  })

  it('keeps the container box while the source has no size', () => {
    expect(
      aspectFitBox({ width: 320, height: 180 }, { width: 0, height: 300 }),
    ).toEqual({ width: 320, height: 180 })
    expect(
      aspectFitBox({ width: 320, height: 180 }, { width: 400, height: 0 }),
    ).toEqual({ width: 320, height: 180 })
  })

  it('collapses to an empty box for a zero-size container', () => {
    const source = { width: 400, height: 300 }
    expect(aspectFitBox({ width: 0, height: 0 }, source)).toEqual({
      width: 0,
      height: 0,
    })
    expect(aspectFitBox({ width: 400, height: 0 }, source)).toEqual({
      width: 0,
      height: 0,
    })
    expect(aspectFitBox({ width: 0, height: 300 }, source)).toEqual({
      width: 0,
      height: 0,
    })
  })
})
