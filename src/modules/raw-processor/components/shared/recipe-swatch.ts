import type { RecipeRgb } from '@lumaforge/luma-color-runtime'

/** The CSS color of an encoded display-sRGB recipe color. */
export function recipeSwatch(rgb: RecipeRgb): string {
  const [r, g, b] = rgb.map((value) => Math.round(value * 255))
  return `rgb(${r} ${g} ${b})`
}

/** A recipe color's chip: a small square with a hairline edge. */
export const RECIPE_SWATCH_CHIP =
  'shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_oklch(0.96_0.006_255/0.18)]'
