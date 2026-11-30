import { describe, expect, it } from 'vitest'

import type { RecipeRbfParams } from './index'
import {
  bakeRecipeRbf,
  createRecipeLook,
  createRowBandProcessor,
  createTableLook,
  NEUTRAL_USER_COLOR_INTENT,
  RECIPE_RBF_MAX_POINTS,
  recipeRbfIssues,
  recipeRbfTransform,
  resolveExportColorGraph,
  validateLook,
} from './index'

const params: RecipeRbfParams = {
  controlPoints: [
    { source: [0.8, 0.3, 0.2], target: [0.85, 0.35, 0.18] },
    { source: [0.2, 0.4, 0.7], target: [0.15, 0.42, 0.75] },
    { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.47] },
    { source: [0.9, 0.85, 0.6], target: [0.95, 0.86, 0.55] },
  ],
}

function node(size: number, r: number, g: number, b: number) {
  return 3 * ((b * size + g) * size + r)
}

describe('the recipe-rbf operator', () => {
  it('bakes its transform at every lattice node, red fastest', () => {
    const size = 9
    const data = bakeRecipeRbf(params, size)
    const transform = recipeRbfTransform(params)
    for (let b = 0; b < size; b++)
      for (let g = 0; g < size; g++)
        for (let r = 0; r < size; r++) {
          const expected = transform([r / 8, g / 8, b / 8])
          const at = node(size, r, g, b)
          for (let c = 0; c < 3; c++)
            expect(data[at + c]).toBe(Math.fround(expected[c]))
        }
  })

  it('moves each control point onto its target when the affine terms can', () => {
    // Four sources in general position leave no residual for the radial
    // weights, so only rounding separates the fit from the targets.
    const transform = recipeRbfTransform(params)
    for (const { source, target } of params.controlPoints)
      transform(source).forEach((value, c) =>
        expect(value).toBeCloseTo(target[c], 12),
      )
  })

  it('is the identity without control points', () => {
    const data = bakeRecipeRbf({ controlPoints: [] }, 3)
    for (let b = 0; b < 3; b++)
      for (let g = 0; g < 3; g++)
        for (let r = 0; r < 3; r++)
          expect([
            ...data.subarray(node(3, r, g, b), node(3, r, g, b) + 3),
          ]).toEqual([r / 2, g / 2, b / 2].map(Math.fround))
  })

  it('samples one function at every size, whether a point lies on a node or between nodes', () => {
    // The point at 0.5 is a node of the 3- and 5-point lattices but not of
    // the 4-point one. Shared coordinates bake to the same values.
    const three = bakeRecipeRbf(params, 3)
    const five = bakeRecipeRbf(params, 5)
    const center = [...three.subarray(node(3, 1, 1, 1), node(3, 1, 1, 1) + 3)]
    expect([...five.subarray(node(5, 2, 2, 2), node(5, 2, 2, 2) + 3)]).toEqual(
      center,
    )
    expect(center).toEqual(
      recipeRbfTransform(params)([0.5, 0.5, 0.5]).map(Math.fround),
    )
    const four = bakeRecipeRbf(params, 4)
    expect([...four.subarray(node(4, 3, 3, 3), node(4, 3, 3, 3) + 3)]).toEqual([
      ...three.subarray(node(3, 2, 2, 2), node(3, 2, 2, 2) + 3),
    ])
  })

  it('writes the smoothed fit, not the target, at a node a control point sits on', () => {
    // More points than affine terms bring the radial weights in, and a
    // nearby point pulling the other way keeps the regularized fit off the
    // target of the point on the center node.
    const conflicted: RecipeRbfParams = {
      controlPoints: [
        ...params.controlPoints,
        { source: [0.5, 0.5, 0.52], target: [0.4, 0.5, 0.5] },
      ],
    }
    const fit = recipeRbfTransform(conflicted)([0.5, 0.5, 0.5])
    expect(Math.fround(fit[0])).not.toBe(Math.fround(0.52))
    const center = node(3, 1, 1, 1)
    expect([
      ...bakeRecipeRbf(conflicted, 3).subarray(center, center + 3),
    ]).toEqual(fit.map(Math.fround))
  })

  it('refuses out-of-range values, too many points and unsupported sizes', () => {
    expect(
      recipeRbfIssues(
        { controlPoints: [{ source: [1.2, 0, 0], target: [0, 0, 0] }] },
        33,
      ),
    ).toEqual([expect.stringMatching(/Control point 1/)])
    expect(
      recipeRbfIssues(
        { controlPoints: [{ source: [0, 0, Number.NaN], target: [0, 0, 0] }] },
        33,
      ),
    ).toHaveLength(1)
    const many = Array.from({ length: RECIPE_RBF_MAX_POINTS + 1 }).fill({
      source: [0, 0, 0] as const,
      target: [0, 0, 0] as const,
    })
    expect(recipeRbfIssues({ controlPoints: many }, 33)).toEqual([
      expect.stringMatching(/at most 256/),
    ])
    expect(recipeRbfIssues(params, 1)).toEqual([
      expect.stringMatching(/outside 2–65/),
    ])
    expect(recipeRbfIssues(params, 66)).toHaveLength(1)
    expect(createRecipeLook(params, 70)).toMatchObject({ ok: false })
  })

  it('builds a confirmed display sRGB look and holds it to that contract', () => {
    const built = createRecipeLook(params)
    if (!built.ok) throw new Error(built.issues[0].message)
    expect(built.look.operator).toMatchObject({
      kind: 'recipe-rbf',
      operatorVersion: 1,
      size: 33,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
    })
    expect(built.look.contract).toEqual({
      role: 'display-look',
      input: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
      output: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
    })
    expect(validateLook(built.look)).toEqual([])
    expect(
      validateLook({
        ...built.look,
        contract: { ...built.look.contract, role: 'technical-output' },
      }),
    ).toEqual([
      expect.objectContaining({
        message: 'A recipe look maps display sRGB to display sRGB.',
      }),
    ])
  })

  it('renders through the TS executor exactly as its baked table', () => {
    const recipe = createRecipeLook(params, 17)
    if (!recipe.ok) throw new Error(recipe.issues[0].message)
    const table = createTableLook(
      {
        size: 17,
        data: recipe.look.operator.data,
        domainMin: [0, 0, 0],
        domainMax: [1, 1, 1],
      },
      {
        role: 'display-look',
        inputProfile: 'display-srgb',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    )
    if (!table.ok) throw new Error(table.issues[0].message)
    const render = (look: typeof table.look) => {
      const graph = resolveExportColorGraph({
        ...NEUTRAL_USER_COLOR_INTENT,
        look,
        intensity: 0.8,
      })
      if (!graph.supported) throw new Error(graph.message)
      const plane = Float32Array.from(
        { length: 64 * 3 },
        (_, i) => (((i * 37) % 64) / 63) ** 2,
      )
      return createRowBandProcessor({
        graph,
        width: 64,
        rowBandRows: 1,
        output: 'srgb-f64',
      }).processFloatRows(plane, 1)
    }
    expect(render(recipe.look)).toEqual(render(table.look))
  })
})
