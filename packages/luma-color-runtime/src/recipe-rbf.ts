import type { LUTGridSize } from './cube-parser'
import { isSupportedLUTSize, lutTableSampleCount } from './cube-parser'
import { isRecord } from './record'

/**
 * The `recipe-rbf` look operator, version 1: control points that move sRGB
 * display colors, interpolated by a cubic radial basis with affine terms.
 * Its declared parameters are its identity; the table is a bake of them.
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

// Diagonal smoothing of the radial system and the pivot below which Gauss–
// Jordan elimination skips a column. Both are part of the version 1 transform.
const REGULARIZATION = 1e-4
const PIVOT_EPSILON = 1e-12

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

const phi = (distance: number) => distance * distance * distance

const distance = (a: RecipeRgb, b: RecipeRgb) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * The (n+4)-square system and its three right sides, one augmented row each:
 * the regularized radial block with the affine terms `1, r, g, b` of each
 * source, the affine side conditions, and the displacements `target − source`.
 */
function augmentedSystem(
  points: readonly RecipeControlPoint[],
): Float64Array[] {
  const n = points.length
  const order = n + 4
  return Array.from({ length: order }, (_, i) => {
    const row = new Float64Array(order + 3)
    if (i >= n) {
      for (let j = 0; j < n; j++)
        row[j] = i === n ? 1 : points[j].source[i - n - 1]
      return row
    }
    const { source, target } = points[i]
    for (let j = 0; j < n; j++) row[j] = phi(distance(source, points[j].source))
    row[i] += REGULARIZATION
    row.set([1, source[0], source[1], source[2]], n)
    for (let c = 0; c < 3; c++) row[order + c] = target[c] - source[c]
    return row
  })
}

/**
 * Solve the augmented rows in place by Gauss–Jordan elimination with partial
 * pivoting and return the three solution columns of each row. A column whose
 * best pivot is below the epsilon is skipped, which defines the solution for
 * fewer than four points or coplanar sources.
 */
function solve(rows: Float64Array[]): Float64Array[] {
  const size = rows.length
  const width = size + 3
  for (let pivot = 0; pivot < size; pivot++) {
    let best = pivot
    for (let row = pivot + 1; row < size; row++)
      if (Math.abs(rows[row][pivot]) > Math.abs(rows[best][pivot])) best = row
    ;[rows[pivot], rows[best]] = [rows[best], rows[pivot]]
    const value = rows[pivot][pivot]
    if (Math.abs(value) < PIVOT_EPSILON) continue
    for (let column = pivot; column < width; column++)
      rows[pivot][column] /= value
    for (let row = 0; row < size; row++) {
      if (row === pivot) continue
      const factor = rows[row][pivot]
      if (factor === 0) continue
      for (let column = pivot; column < width; column++)
        rows[row][column] -= factor * rows[pivot][column]
    }
  }
  return rows.map((row) => row.subarray(size))
}

/** The version 1 transform of these parameters, for one sRGB display color. */
export function recipeRbfTransform(
  params: RecipeRbfParams,
): (rgb: RecipeRgb) => [number, number, number] {
  const points = params.controlPoints
  const n = points.length
  if (n === 0) return ([r, g, b]) => [r, g, b]
  const weights = solve(augmentedSystem(points))
  const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
  return (rgb) => {
    const out: [number, number, number] = [0, 0, 0]
    for (let c = 0; c < 3; c++)
      out[c] =
        rgb[c] +
        weights[n][c] +
        weights[n + 1][c] * rgb[0] +
        weights[n + 2][c] * rgb[1] +
        weights[n + 3][c] * rgb[2]
    for (let i = 0; i < n; i++) {
      const basis = phi(distance(rgb, points[i].source))
      for (let c = 0; c < 3; c++) out[c] += weights[i][c] * basis
    }
    return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2])]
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
