import { COMPILE_TARGETS, compileTargetById } from '@lumaforge/look-compiler'
import { describe, expect, it } from 'vitest'

import {
  CAMERA_RAW_GRIDS,
  compileTargetOptions,
  PAGE_COMPILE_TARGETS,
} from './compile-facts'

// The page offers what the compiler declares; its main thread cannot read
// the registry, so these hold the page's copy to it.
describe('the compile choices a page offers', () => {
  it('names registered targets', () => {
    expect(PAGE_COMPILE_TARGETS).toEqual(
      COMPILE_TARGETS.map((target) => target.id),
    )
  })

  it('offers the Camera Raw grids its target declares, its default first', () => {
    const { options } = compileTargetById('adobe-rgbtable-xmp')!
    expect('grid' in options).toBe(true)
    expect('grid' in options && CAMERA_RAW_GRIDS).toEqual(
      'grid' in options && options.grid.values,
    )
    expect(compileTargetOptions('adobe-rgbtable-xmp', 64)).toEqual({
      grid: 64,
    })
    expect(compileTargetOptions('panasonic-lumix-cube', 64)).toEqual({})
    expect(
      Object.keys(compileTargetById('panasonic-lumix-cube')!.options),
    ).toEqual([])
  })
})
