import type { LUTGridSize } from './cube-parser'
import { isSupportedLUTSize, lutTableSampleCount } from './cube-parser'
import { isRecord } from './record'

/**
 * The `recipe-rbf` look operator, version 1: control points that each move
 * the sRGB display colors near their source toward their target, blended
 * by a compactly supported radial falloff. Its declared parameters are its
 * identity; the table is a bake of them.
 */
export const RECIPE_RBF_VERSION = 1
export const RECIPE_RBF_DEFAULT_SIZE = 33
export const RECIPE_RBF_MAX_POINTS = 256

export type RecipeRgb = readonly [number, number, number]

export interface RecipeControlPoint {
  /** The sRGB-encoded display color to move. */
  readonly source: RecipeRgb
  /** The sRGB-encoded display color it moves to. */
  readonly target: RecipeRgb
}

export interface RecipeRbfParams {
  readonly controlPoints: readonly RecipeControlPoint[]
}

/** Three finite channels within [0, 1]: a recipe color. */
export function isRecipeRgb(value: unknown): value is RecipeRgb {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every(
      (channel) =>
        typeof channel === 'number' &&
        Number.isFinite(channel) &&
        channel >= 0 &&
        channel <= 1,
    )
  )
}

/** Why these parameters and size cannot define a version 1 recipe, if they cannot. */
export function recipeRbfIssues(params: unknown, size: unknown): string[] {
  const issues: string[] = []
  if (!isSupportedLUTSize(size))
    issues.push(`Recipe grid size ${String(size)} is outside 2–65.`)
  const points = isRecord(params) ? params.controlPoints : undefined
  if (!Array.isArray(points)) {
    issues.push('A recipe requires a list of control points.')
    return issues
  }
  if (points.length > RECIPE_RBF_MAX_POINTS)
    issues.push(
      `A recipe holds at most ${RECIPE_RBF_MAX_POINTS} control points, not ${points.length}.`,
    )
  // `entries` visits the holes of a sparse list, which `forEach` skips.
  for (const [index, point] of points.entries()) {
    if (
      !isRecord(point) ||
      !isRecipeRgb(point.source) ||
      !isRecipeRgb(point.target)
    )
      issues.push(
        `Control point ${index + 1} needs a source and a target, each three finite values within [0, 1].`,
      )
  }
  return issues
}

/**
 * A frozen copy of the parameters, holding only each point's source and
 * target, so the identity read from it cannot drift from the bake made from it.
 */
export function ownRecipeParams(params: RecipeRbfParams): RecipeRbfParams {
  return Object.freeze({
    controlPoints: Object.freeze(
      params.controlPoints.map(({ source, target }) =>
        Object.freeze({
          source: Object.freeze([source[0], source[1], source[2]] as const),
          target: Object.freeze([target[0], target[1], target[2]] as const),
        }),
      ),
    ),
  })
}

// The version 1 literals. A point reaches colors within R of its source
// (squared here) in a metric that counts the gray component of a
// difference at 0.35 of its length, so a color's shades follow it across a
// wide lightness range; sources within EPSILON of each other share one
// move. A lightness move stretches its reach along the gray axis on the side
// it moves toward, by KAPPA, so the colors in the path of a lightness move
// are pushed ahead of it rather than overtaken.
const RADIUS_SQUARED = 0.0484
const EPSILON_SQUARED = 0.0004
const GRAY_WEIGHT_SQUARED = 0.1225
const OFF_GRAY = (1 - GRAY_WEIGHT_SQUARED) / 3
const GRAY_PER_MOVE = GRAY_WEIGHT_SQUARED / 3
const KAPPA_SQUARED = 11.79648
// A point's chroma move turns and scales the chroma of each color near it
// as it does the source's, and also shifts them by a share that is whole
// for a gray source and falls as the source's chroma grows past this scale
// (squared): a gray pick tints the grays near it, a muted pick tints them a
// little, and a saturated one by a share too small to see. Chroma is measured in an orthonormal
// basis of the plane across gray, (1, -1, 0) / √2 and (1, 1, -2) / √6.
const GRAY_CHROMA_SQUARED = 0.0001
const ROOT_TWO = 1.4142135623730951
const ROOT_SIX = 2.449489742783178

function chromaOf(rgb: ArrayLike<number>): readonly [number, number] {
  return [
    (rgb[0] - rgb[1]) / ROOT_TWO,
    (rgb[0] + rgb[1] - 2 * rgb[2]) / ROOT_SIX,
  ]
}

/**
 * The version 1 transform of these parameters, for one sRGB display color.
 * Each point's move fades with the color's distance from its source to
 * nothing at the radius (a poly6 falloff), and the moves that reach a color
 * are blended with weights that favor the nearest source, so the color
 * moves by no more than the largest of them. A move's gray part shifts the
 * colors near the source; its chroma part acts on each color's own chroma,
 * turned and scaled as the source's is (never more than the source's move),
 * so desaturating a muted color leaves the grays beside it gray. Beyond
 * every point's reach a color stays as it is; zero points is the identity.
 * Limits remain: a
 * chroma move beyond about 0.04, or a hue move beyond about 24 degrees on a
 * saturated color, folds the colors it passes; taking a color to gray
 * collapses the chroma around it, and more chroma near the gamut's edge
 * clips the colors it pushes past it; distinct sources closer than about
 * 0.05 pull each other off their targets.
 */
export function recipeRbfTransform(
  params: RecipeRbfParams,
): (rgb: RecipeRgb) => [number, number, number] {
  // A point given again is the same point: it counts once, so repeating a
  // pick never shifts the blend toward it.
  const seen = new Set<string>()
  const distinct = params.controlPoints.filter(({ source, target }) => {
    const key = `${source.join()};${target.join()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const points = distinct.map(({ source, target }) => {
    const lift =
      target[0] - source[0] + (target[1] - source[1]) + (target[2] - source[2])
    const stretched = Math.max(
      RADIUS_SQUARED,
      KAPPA_SQUARED * GRAY_PER_MOVE * lift * lift,
    )
    const from = chromaOf(source)
    const to = chromaOf(target)
    return {
      source,
      lift,
      shrink: (1 - RADIUS_SQUARED / stretched) * GRAY_PER_MOVE,
      from,
      fromChroma: Math.sqrt(from[0] * from[0] + from[1] * from[1]),
      turn: [to[0] - from[0], to[1] - from[1]] as const,
    }
  })
  const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
  return (rgb) => {
    const own = chromaOf(rgb)
    const ownChroma = Math.sqrt(own[0] * own[0] + own[1] * own[1])
    let weight = 0
    let r = 0
    let g = 0
    let b = 0
    for (const { source, lift, shrink, from, fromChroma, turn } of points) {
      const dr = rgb[0] - source[0]
      const dg = rgb[1] - source[1]
      const db = rgb[2] - source[2]
      const gray = dr + dg + db
      let squared = dr * dr + dg * dg + db * db - OFF_GRAY * gray * gray
      // Toward where its move goes, a point reaches further along gray.
      if (gray * lift > 0) squared -= shrink * gray * gray
      if (squared >= RADIUS_SQUARED) continue
      // Products only, not `**`, whose result each engine approximates.
      const left = 1 - squared / RADIUS_SQUARED
      const fade = left * left * left
      const near = fade / (EPSILON_SQUARED + squared)
      weight += near
      // The chroma move as it acts on this color: the change from the
      // source's chroma to the target's, times this color's chroma over the
      // source's (a complex ratio, its length capped at 1).
      const scale =
        fromChroma * Math.max(ownChroma, fromChroma) + GRAY_CHROMA_SQUARED
      const along =
        (own[0] * from[0] + own[1] * from[1] + GRAY_CHROMA_SQUARED) / scale
      const across = (own[1] * from[0] - own[0] * from[1]) / scale
      const re = turn[0] * along - turn[1] * across
      const im = turn[0] * across + turn[1] * along
      const share = fade * near
      const level = lift / 3
      r += share * (level + (re / ROOT_TWO + im / ROOT_SIX))
      g += share * (level + (-re / ROOT_TWO + im / ROOT_SIX))
      b += share * (level + (-2 * im) / ROOT_SIX)
    }
    if (weight === 0) return [rgb[0], rgb[1], rgb[2]]
    return [
      clamp01(rgb[0] + r / weight),
      clamp01(rgb[1] + g / weight),
      clamp01(rgb[2] + b / weight),
    ]
  }
}

/** Sample the transform on a `size`³ lattice, red fastest, as a LUT table. */
export function bakeRecipeRbf(
  params: RecipeRbfParams,
  size: LUTGridSize,
): Float32Array {
  const transform = recipeRbfTransform(params)
  const data = new Float32Array(lutTableSampleCount(size))
  const last = size - 1
  let index = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        data.set(transform([r / last, g / last, b / last]), index)
        index += 3
      }
  return data
}
