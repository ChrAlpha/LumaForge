import type { LUTGridSize } from './cube-parser'
import { isSupportedLUTSize } from './cube-parser'
import type { RecipeControlPoint, RecipeRbfParams } from './recipe-rbf'
import {
  isRecipeRgb,
  RECIPE_RBF_DEFAULT_SIZE,
  RECIPE_RBF_MAX_POINTS,
} from './recipe-rbf'
import { isRecord } from './record'

/** The recipe document schema; version 1 declares the `recipe-rbf` operator, version 1. */
export const RECIPE_DOCUMENT_SCHEMA = 'lumaforge.recipe.v1'

export interface RecipeDocument {
  readonly title: string
  readonly size: LUTGridSize
  readonly params: RecipeRbfParams
}

export type RecipeDocumentResult =
  | { readonly ok: true; readonly recipe: RecipeDocument }
  | { readonly ok: false; readonly issues: readonly string[] }

const DOCUMENT_MEMBERS = ['schema', 'title', 'size', 'control_points']
const POINT_MEMBERS = ['source', 'target']

function unknownMembers(
  value: Record<string, unknown>,
  known: readonly string[],
  path: string,
): string[] {
  return Object.keys(value)
    .filter((key) => !known.includes(key))
    .map((key) => `${path}${key}: is not a recipe member.`)
}

function readPoints(value: unknown, issues: string[]): RecipeControlPoint[] {
  if (!Array.isArray(value)) {
    issues.push('control_points: must be an array of control points.')
    return []
  }
  if (value.length > RECIPE_RBF_MAX_POINTS) {
    issues.push(
      `control_points: holds at most ${RECIPE_RBF_MAX_POINTS} points, not ${value.length}.`,
    )
    return []
  }
  return value.flatMap((point, index) => {
    const path = `control_points.${index}`
    if (!isRecord(point)) {
      issues.push(`${path}: must be an object with a source and a target.`)
      return []
    }
    issues.push(...unknownMembers(point, POINT_MEMBERS, `${path}.`))
    const { source, target } = point
    for (const [name, rgb] of [
      ['source', source],
      ['target', target],
    ] as const) {
      if (!isRecipeRgb(rgb))
        issues.push(
          `${path}.${name}: must be three finite numbers within [0, 1].`,
        )
    }
    return isRecipeRgb(source) && isRecipeRgb(target)
      ? [{ source: [...source], target: [...target] } as RecipeControlPoint]
      : []
  })
}

/**
 * Read a `lumaforge.recipe.v1` document. A title or size it omits falls back
 * to the source's file name without its extension and to 33. Every member is
 * closed, and a value outside its bounds is refused, never clamped.
 */
export function parseRecipeDocument(
  text: string,
  options: { readonly sourceName?: string } = {},
): RecipeDocumentResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    return {
      ok: false,
      issues: [
        `The recipe is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ],
    }
  }
  if (!isRecord(value))
    return { ok: false, issues: ['The recipe must be a JSON object.'] }
  if (value.schema !== RECIPE_DOCUMENT_SCHEMA)
    return {
      ok: false,
      issues: [`schema: must be "${RECIPE_DOCUMENT_SCHEMA}".`],
    }
  const issues = unknownMembers(value, DOCUMENT_MEMBERS, '')
  const { title, size = RECIPE_RBF_DEFAULT_SIZE } = value
  if (title !== undefined && (typeof title !== 'string' || !title.trim()))
    issues.push('title: must be a non-empty string.')
  if (!isSupportedLUTSize(size))
    issues.push('size: must be an integer grid size from 2 to 65.')
  const controlPoints = readPoints(value.control_points, issues)
  if (issues.length) return { ok: false, issues }
  return {
    ok: true,
    recipe: {
      title:
        (title as string | undefined) ??
        options.sourceName?.replace(/\.json$/i, '') ??
        'Untitled recipe',
      size: size as LUTGridSize,
      params: { controlPoints },
    },
  }
}

/** A recipe value as a document writes it: six decimals, the precision an 8-bit picture cannot tell apart. */
export function recipeDocumentValue(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/**
 * The `lumaforge.recipe.v1` text of a recipe: its members in schema order,
 * each value to six decimals, two-space indentation and a final newline.
 * ECMAScript fixes how a number is spelled, so the same recipe writes the
 * same bytes in every engine, and reading them back gives the recipe with
 * its values so rounded.
 */
export function writeRecipeDocument(recipe: RecipeDocument): string {
  const rgb = (value: readonly number[]) => value.map(recipeDocumentValue)
  return `${JSON.stringify(
    {
      schema: RECIPE_DOCUMENT_SCHEMA,
      title: recipe.title,
      size: recipe.size,
      control_points: recipe.params.controlPoints.map((point) => ({
        source: rgb(point.source),
        target: rgb(point.target),
      })),
    },
    null,
    2,
  )}\n`
}
