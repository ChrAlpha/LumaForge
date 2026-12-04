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

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/** A distinct point, with the constants of its move. */
interface ReachingPoint {
  readonly source0: number
  readonly source1: number
  readonly source2: number
  readonly lift: number
  readonly level: number
  readonly shrink: number
  readonly from0: number
  readonly from1: number
  readonly fromChroma: number
  readonly turn0: number
  readonly turn1: number
}

function reachingPoints(params: RecipeRbfParams): ReachingPoint[] {
  // A point given again is the same point: it counts once, so repeating a
  // pick never shifts the blend toward it.
  const seen = new Set<string>()
  const points: ReachingPoint[] = []
  for (const { source, target } of params.controlPoints) {
    const key = `${source.join()};${target.join()}`
    if (seen.has(key)) continue
    seen.add(key)
    const lift =
      target[0] - source[0] + (target[1] - source[1]) + (target[2] - source[2])
    const stretched = Math.max(
      RADIUS_SQUARED,
      KAPPA_SQUARED * GRAY_PER_MOVE * lift * lift,
    )
    const [from0, from1] = chromaOf(source)
    const [to0, to1] = chromaOf(target)
    points.push({
      source0: source[0],
      source1: source[1],
      source2: source[2],
      lift,
      level: lift / 3,
      shrink: (1 - RADIUS_SQUARED / stretched) * GRAY_PER_MOVE,
      from0,
      from1,
      fromChroma: Math.sqrt(from0 * from0 + from1 * from1),
      turn0: to0 - from0,
      turn1: to1 - from1,
    })
  }
  return points
}

// What the points that reach a color add up to, kept per color: their
// weight, their weighted move on each channel, and the color's own chroma
// (two coordinates and their length), recorded when the first one reaches it.
const SUMS_STRIDE = 7

/**
 * Add what one point does to the colors (reds[r], green, blue), r from
 * `first` to `last`, to their sums, `SUMS_STRIDE` apart from r = 0. A color
 * beyond the point's reach gets nothing.
 */
function addMoves(
  point: ReachingPoint,
  reds: Float64Array,
  first: number,
  last: number,
  green: number,
  blue: number,
  sums: Float64Array,
): void {
  const { source0, source1, source2, lift, level, shrink } = point
  const { from0, from1, fromChroma, turn0, turn1 } = point
  const dg = green - source1
  const db = blue - source2
  for (let r = first; r <= last; r++) {
    const red = reds[r]
    const dr = red - source0
    const gray = dr + dg + db
    let squared = dr * dr + dg * dg + db * db - OFF_GRAY * gray * gray
    // Toward where its move goes, a point reaches further along gray.
    if (gray * lift > 0) squared -= shrink * gray * gray
    if (squared >= RADIUS_SQUARED) continue
    const at = r * SUMS_STRIDE
    if (sums[at] === 0) {
      const own0 = (red - green) / ROOT_TWO
      const own1 = (red + green - 2 * blue) / ROOT_SIX
      sums[at + 4] = own0
      sums[at + 5] = own1
      sums[at + 6] = Math.sqrt(own0 * own0 + own1 * own1)
    }
    // Products only, not `**`, whose result each engine approximates.
    const left = 1 - squared / RADIUS_SQUARED
    const fade = left * left * left
    const near = fade / (EPSILON_SQUARED + squared)
    sums[at] += near
    // The chroma move as it acts on this color: the change from the
    // source's chroma to the target's, times this color's chroma over the
    // source's (a complex ratio, its length capped at 1).
    const own0 = sums[at + 4]
    const own1 = sums[at + 5]
    const scale =
      fromChroma * Math.max(sums[at + 6], fromChroma) + GRAY_CHROMA_SQUARED
    const along = (own0 * from0 + own1 * from1 + GRAY_CHROMA_SQUARED) / scale
    const across = (own1 * from0 - own0 * from1) / scale
    const re = turn0 * along - turn1 * across
    const im = turn0 * across + turn1 * along
    const share = fade * near
    // A quotient's sign is its dividend's, so -re / √2 is -(re / √2) exactly.
    const reShare = re / ROOT_TWO
    const imShare = im / ROOT_SIX
    sums[at + 1] += share * (level + (reShare + imShare))
    sums[at + 2] += share * (level + (-reShare + imShare))
    sums[at + 3] += share * (level + (-2 * im) / ROOT_SIX)
  }
}

/** A channel moved by the blend of its sums; untouched when no point reaches it. */
function blend(channel: number, move: number, weight: number): number {
  return weight === 0 ? channel : clamp01(channel + move / weight)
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
  const points = reachingPoints(params)
  // One color is a row of one.
  const red = new Float64Array(1)
  const sums = new Float64Array(SUMS_STRIDE)
  return ([r, g, b]) => {
    red[0] = r
    sums.fill(0)
    for (const point of points) addMoves(point, red, 0, 0, g, b, sums)
    return [
      blend(r, sums[1], sums[0]),
      blend(g, sums[2], sums[0]),
      blend(b, sums[3], sums[0]),
    ]
  }
}

// A point's reach bounded a little wide, so that no rounding in its metric
// reaches a node the bound leaves out.
const REACH_BOUND = RADIUS_SQUARED + 1e-9

/**
 * Sample the transform on a `size`³ lattice, red fastest, as a LUT table.
 * Row by row, each point whose reach may cross the row adds its move, in
 * the transform's order and arithmetic, to the nodes there. The bound on
 * its reach is its metric with the gray stretch on both sides, k = OFF_GRAY
 * + shrink: an ellipsoid around its source, √(bound · (1 + k / (1 - 3k)))
 * from it along each axis, that meets a row (with c = dg + db) where
 * (1 - k)·dr² - 2k·c·dr + dg² + db² - k·c² < bound. A node no point
 * reaches keeps its own color.
 */
export function bakeRecipeRbf(
  params: RecipeRbfParams,
  size: LUTGridSize,
): Float32Array {
  const last = size - 1
  const axis = Float64Array.from({ length: size }, (_, index) => index / last)
  const reach = reachingPoints(params).map((point) => {
    const k = OFF_GRAY + point.shrink
    const extent = Math.sqrt(REACH_BOUND * (1 + k / (1 - 3 * k)))
    const bounds = (source: number) =>
      [
        Math.max(0, Math.floor((source - extent) * last)),
        Math.min(last, Math.ceil((source + extent) * last)),
      ] as const
    const [firstG, lastG] = bounds(point.source1)
    const [firstB, lastB] = bounds(point.source2)
    return { point, k, firstG, lastG, firstB, lastB }
  })
  const sums = new Float64Array(size * SUMS_STRIDE)
  const data = new Float32Array(lutTableSampleCount(size))
  let node = 0
  for (let b = 0; b < size; b++) {
    const crossing = reach.filter(
      ({ firstB, lastB }) => firstB <= b && b <= lastB,
    )
    for (let g = 0; g < size; g++) {
      // The sums hold this row's once a point's bound meets it.
      let reached = false
      for (const { point, k, firstG, lastG } of crossing) {
        if (g < firstG || g > lastG) continue
        const dg = axis[g] - point.source1
        const db = axis[b] - point.source2
        const c = dg + db
        const half = k * c
        const discriminant =
          half * half - (1 - k) * (dg * dg + db * db - k * c * c - REACH_BOUND)
        if (discriminant < 0) continue
        const root = Math.sqrt(discriminant)
        const firstR = Math.max(
          0,
          Math.floor((point.source0 + (half - root) / (1 - k)) * last),
        )
        const lastR = Math.min(
          last,
          Math.ceil((point.source0 + (half + root) / (1 - k)) * last),
        )
        if (firstR > lastR) continue
        if (!reached) sums.fill(0)
        reached = true
        addMoves(point, axis, firstR, lastR, axis[g], axis[b], sums)
      }
      for (let r = 0; r < size; r++) {
        const at = r * SUMS_STRIDE
        const weight = reached ? sums[at] : 0
        data[node++] = blend(axis[r], sums[at + 1], weight)
        data[node++] = blend(axis[g], sums[at + 2], weight)
        data[node++] = blend(axis[b], sums[at + 3], weight)
      }
    }
  }
  return data
}
