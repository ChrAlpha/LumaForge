import { describe, expect, it } from 'vitest'

import {
  parseRecipeDocument,
  RECIPE_RBF_MAX_POINTS,
  writeRecipeDocument,
} from './index'

const point = { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }

const parse = (document: unknown, sourceName?: string) =>
  parseRecipeDocument(JSON.stringify(document), { sourceName })

describe('parseRecipeDocument', () => {
  it('reads a full document', () => {
    expect(
      parse({
        schema: 'lumaforge.recipe.v1',
        title: 'Warm skin',
        size: 17,
        control_points: [point],
      }),
    ).toEqual({
      ok: true,
      recipe: {
        title: 'Warm skin',
        size: 17,
        params: { controlPoints: [point] },
      },
    })
  })

  it('falls back to the file name and a 33-point grid', () => {
    expect(
      parse(
        { schema: 'lumaforge.recipe.v1', control_points: [] },
        'Warm skin.JSON',
      ),
    ).toEqual({
      ok: true,
      recipe: { title: 'Warm skin', size: 33, params: { controlPoints: [] } },
    })
  })

  it.each([
    ['invalid JSON', '{"schema": ', [/^The recipe is not valid JSON/]],
    ['a JSON array', '[]', [/^The recipe must be a JSON object\.$/]],
    [
      'another schema',
      JSON.stringify({ schema: 'lumaforge.look.v1', control_points: [] }),
      [/^schema: /],
    ],
  ])('refuses %s', (_label, text, issues) => {
    expect(parseRecipeDocument(text)).toEqual({
      ok: false,
      issues: issues.map((issue) => expect.stringMatching(issue)),
    })
  })

  it('names every refused member by its path', () => {
    const result = parse({
      schema: 'lumaforge.recipe.v1',
      title: ' ',
      size: 66,
      operator_version: 2,
      control_points: [
        point,
        { ...point, matchConfidence: 0.5 },
        { source: [0, 1.2, 0], target: [0, 0, Number.NaN] },
        'red',
      ],
    })
    expect(result.ok ? [] : result.issues.map((i) => i.split(':')[0])).toEqual([
      'operator_version',
      'title',
      'size',
      'control_points.1.matchConfidence',
      'control_points.2.source',
      'control_points.2.target',
      'control_points.3',
    ])
  })

  it('refuses more points than the operator holds', () => {
    expect(
      parse({
        schema: 'lumaforge.recipe.v1',
        control_points: Array.from({ length: RECIPE_RBF_MAX_POINTS + 1 }).fill(
          point,
        ),
      }),
    ).toEqual({
      ok: false,
      issues: [expect.stringMatching(/^control_points: holds at most 256/)],
    })
  })

  it('refuses a fractional size and an absent point list', () => {
    expect(parse({ schema: 'lumaforge.recipe.v1', size: 16.5 })).toMatchObject({
      ok: false,
      issues: [
        expect.stringMatching(/^size: /),
        expect.stringMatching(/^control_points: /),
      ],
    })
  })
})

describe('writeRecipeDocument', () => {
  const recipe = {
    title: 'Skin warm',
    size: 33 as const,
    params: {
      controlPoints: [
        {
          source: [0.71234567, 0.52, 0.4] as const,
          target: [0.75, 0.5, 0.36000004] as const,
        },
      ],
    },
  }

  it('writes members in schema order with each value as written, which reads back exactly', () => {
    const text = writeRecipeDocument(recipe)
    expect(text).toBe(
      `${JSON.stringify(
        {
          schema: 'lumaforge.recipe.v1',
          title: 'Skin warm',
          size: 33,
          control_points: [
            {
              source: [0.71234567, 0.52, 0.4],
              target: [0.75, 0.5, 0.36000004],
            },
          ],
        },
        null,
        2,
      )}\n`,
    )
    const read = parseRecipeDocument(text)
    if (!read.ok) throw new Error(read.issues[0])
    expect(read.recipe).toEqual(recipe)
    expect(writeRecipeDocument(read.recipe)).toBe(text)
  })

  it('writes an empty recipe that reads back', () => {
    const empty = { ...recipe, params: { controlPoints: [] } }
    expect(parseRecipeDocument(writeRecipeDocument(empty))).toEqual({
      ok: true,
      recipe: empty,
    })
  })
})
