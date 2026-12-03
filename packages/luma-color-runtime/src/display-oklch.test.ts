import { describe, expect, it } from 'vitest'

import { displaySrgbToOklch, oklchToDisplaySrgb } from './display-oklch'

describe('display sRGB as OKLCH', () => {
  it('reads white, black and an sRGB red where OKLCH puts them, and returns them', () => {
    expect(displaySrgbToOklch([1, 1, 1])).toMatchObject({
      l: expect.closeTo(1, 4),
      c: expect.closeTo(0, 3),
    })
    expect(displaySrgbToOklch([0, 0, 0])).toMatchObject({
      l: expect.closeTo(0, 6),
    })
    const red = displaySrgbToOklch([1, 0, 0])
    expect(red.l).toBeCloseTo(0.628, 2)
    expect(red.c).toBeCloseTo(0.258, 2)
    expect(red.h).toBeCloseTo(29.2, 0)
    for (const rgb of [
      [0.2, 0.4, 0.6],
      [0.9, 0.7, 0.3],
      [0.5, 0.5, 0.5],
    ]) {
      const back = oklchToDisplaySrgb(displaySrgbToOklch(rgb))
      for (const [index, value] of back.entries())
        expect(value).toBeCloseTo(rgb[index], 4)
    }
  })

  it('keeps lightness and hue and takes the largest chroma sRGB holds for a color outside it', () => {
    const asked = { l: 0.7, c: 0.4, h: 150 }
    const rgb = oklchToDisplaySrgb(asked)
    for (const value of rgb) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
    const got = displaySrgbToOklch(rgb)
    expect(got.l).toBeCloseTo(0.7, 3)
    expect(got.h).toBeCloseTo(150, 0)
    expect(got.c).toBeLessThan(0.4)
    // A little more chroma at that lightness and hue leaves sRGB.
    const more = oklchToDisplaySrgb({ ...asked, c: got.c + 0.01 })
    expect(displaySrgbToOklch(more).c).toBeCloseTo(got.c, 3)
  })

  it('takes the outermost chroma sRGB holds near blue, where in-gamut colors leave and come back along a hue', () => {
    const blue = displaySrgbToOklch([0, 0, 1])
    // More chroma than sRGB holds at blue's lightness and hue: blue itself,
    // at the gamut's corner.
    const fitted = displaySrgbToOklch(oklchToDisplaySrgb({ ...blue, c: 0.37 }))
    expect(fitted.c).toBeGreaterThanOrEqual(blue.c - 1e-4)
    expect(fitted.h).toBeCloseTo(blue.h, 0)
    // Blue a little darker: the same blue scaled down in linear light.
    const darker = oklchToDisplaySrgb({ ...blue, l: 0.45 })
    expect(darker[0]).toBeLessThan(1e-3)
    expect(darker[1]).toBeLessThan(1e-3)
    expect(displaySrgbToOklch(darker).c).toBeGreaterThan(0.311)
  })

  it('leaves no chroma that sRGB holds between the answer and the one asked', () => {
    const asked = 0.4
    for (const l of [0.2, 0.45, 0.6, 0.85])
      for (let h = 0; h < 360; h += 15) {
        const got = displaySrgbToOklch(oklchToDisplaySrgb({ l, c: asked, h }))
        expect(got.l).toBeCloseTo(l, 3)
        for (let step = 1; step <= 200; step++) {
          const c = got.c + ((asked - got.c) * step) / 200
          // A chroma sRGB holds would come back as asked: above the answer,
          // each comes back to it.
          const back = displaySrgbToOklch(oklchToDisplaySrgb({ l, c, h }))
          expect(back.c).toBeCloseTo(got.c, 3)
        }
      }
  })
})
