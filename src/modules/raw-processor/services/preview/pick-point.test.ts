import { describe, expect, it } from 'vitest'

import { pickPointOnPhoto } from './pick-point'

describe('a click on the photo', () => {
  it('reads the point on a surface the photo fills, at any zoom and pan the surface carries', () => {
    // A zoomed, panned WebGPU surface: its box on screen is the photo's.
    const surface = { left: -200, top: 50, width: 1600, height: 1200 }
    expect(pickPointOnPhoto(600, 650, surface, 4 / 3)).toEqual({
      u: 0.5,
      v: 0.5,
    })
    expect(pickPointOnPhoto(-200, 50, surface, 4 / 3)).toEqual({ u: 0, v: 0 })
  })

  it('reads the point on the photo fitted inside a wider surface, and nothing in the bars beside it', () => {
    // The CPU canvas fills its container and draws a 3:2 frame centered in it.
    const surface = { left: 0, top: 0, width: 1000, height: 400 }
    // The photo is 600 wide, from x = 200 to 800.
    expect(pickPointOnPhoto(500, 200, surface, 3 / 2)).toEqual({
      u: 0.5,
      v: 0.5,
    })
    expect(pickPointOnPhoto(200, 0, surface, 3 / 2)).toEqual({ u: 0, v: 0 })
    expect(pickPointOnPhoto(150, 200, surface, 3 / 2)).toBeNull()
  })

  it('reads nothing on an empty surface', () => {
    expect(
      pickPointOnPhoto(0, 0, { left: 0, top: 0, width: 0, height: 0 }, 1),
    ).toBeNull()
  })
})
