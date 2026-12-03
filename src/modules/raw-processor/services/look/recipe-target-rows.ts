import type { Oklch } from '@lumaforge/luma-color-runtime'

/**
 * The rows a recipe point's target is set with, on every surface: OKLCH
 * lightness and chroma in hundredths, hue in degrees, each resting at the
 * picked color.
 */
export interface RecipeTargetRow {
  readonly field: keyof Oklch
  readonly labelKey:
    | 'raw.look.recipe.lightness'
    | 'raw.look.recipe.chroma'
    | 'raw.look.recipe.hue'
  readonly min: number
  readonly max: number
  readonly step: number
  /** The row's value for a color. */
  readonly read: (color: Oklch) => number
  /** The color with this row set to a value. */
  readonly write: (color: Oklch, value: number) => Oklch
  readonly format: (value: number) => string
}

function round(value: number, places: number) {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

export const RECIPE_TARGET_ROWS: readonly RecipeTargetRow[] = [
  {
    field: 'l',
    labelKey: 'raw.look.recipe.lightness',
    min: 0,
    max: 100,
    step: 0.5,
    read: (color) => round(color.l * 100, 1),
    write: (color, value) => ({ ...color, l: value / 100 }),
    format: (value) => value.toFixed(1),
  },
  {
    field: 'c',
    labelKey: 'raw.look.recipe.chroma',
    min: 0,
    max: 37,
    step: 0.5,
    read: (color) => round(color.c * 100, 1),
    write: (color, value) => ({ ...color, c: value / 100 }),
    format: (value) => value.toFixed(1),
  },
  {
    field: 'h',
    labelKey: 'raw.look.recipe.hue',
    min: 0,
    max: 359,
    step: 1,
    read: (color) => round(color.h, 0),
    write: (color, value) => ({ ...color, h: value }),
    format: (value) => `${value.toFixed(0)}°`,
  },
]
