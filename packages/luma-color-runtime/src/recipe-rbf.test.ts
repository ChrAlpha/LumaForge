import { describe, expect, it } from 'vitest'

import type { RecipeControlPoint, RecipeRbfParams, RecipeRgb } from './index'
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

  // Values from the archived generator's solve and evaluation. Math.hypot may
  // differ by an ULP across engines, so the comparison keeps a tolerance far
  // below any change to the basis, the diagonal or the pivot rule.
  it.each<[string, RecipeControlPoint[], [RecipeRgb, RecipeRgb][]]>([
    [
      'six points, where the radial weights and the diagonal count',
      [
        { source: [0.8, 0.3, 0.2], target: [0.85, 0.35, 0.18] },
        { source: [0.2, 0.4, 0.7], target: [0.15, 0.42, 0.75] },
        { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.47] },
        { source: [0.9, 0.85, 0.6], target: [0.95, 0.86, 0.55] },
        { source: [0.3, 0.6, 0.25], target: [0.28, 0.66, 0.2] },
        { source: [0.65, 0.2, 0.55], target: [0.7, 0.18, 0.6] },
      ],
      [
        [
          [0.25, 0.5, 0.75],
          [0.20683722610775607, 0.5107055513932492, 0.7813488222408498],
        ],
        [
          [0.6, 0.35, 0.45],
          [0.6389825936496916, 0.3485860142385178, 0.44522390018908836],
        ],
        [
          [0.95, 0.9, 0.05],
          [0.9877394887668679, 1, 0],
        ],
      ],
    ],
    [
      'near-duplicate sources pulling apart',
      [
        { source: [0.4, 0.4, 0.4], target: [0.45, 0.4, 0.4] },
        { source: [0.4, 0.4, 0.401], target: [0.4, 0.45, 0.4] },
        { source: [0.7, 0.2, 0.3], target: [0.72, 0.2, 0.28] },
        { source: [0.1, 0.8, 0.6], target: [0.1, 0.82, 0.62] },
        { source: [0.9, 0.9, 0.1], target: [0.88, 0.9, 0.12] },
      ],
      [
        [
          [0.25, 0.5, 0.75],
          [0, 1, 0.6859726763819814],
        ],
        [
          [0.6, 0.35, 0.45],
          [0, 1, 0.40398048896461314],
        ],
        [
          [0.95, 0.9, 0.05],
          [1, 0.6512602766370361, 0.07594434270894822],
        ],
      ],
    ],
    [
      'collinear sources, whose rounding residues the pivot rule skips',
      [
        { source: [0.1, 0.2, 0.3], target: [0.15, 0.2, 0.28] },
        { source: [0.3, 0.4, 0.5], target: [0.3, 0.45, 0.5] },
        { source: [0.7, 0.8, 0.9], target: [0.68, 0.8, 0.95] },
      ],
      [
        [
          [0.25, 0.5, 0.75],
          [0.2588040106616441, 0.5444299800094172, 0.7445380013327055],
        ],
        [
          [0.6, 0.35, 0.45],
          [0.5633935403011683, 0.4030121119353098, 0.484799192537646],
        ],
        [
          [0.95, 0.9, 0.05],
          [0.8920861516092805, 0.9164009657325993, 0.12807326895115992],
        ],
      ],
    ],
    [
      'nearly coplanar sources, whose small pivot the rule keeps',
      [
        { source: [0.2, 0.3, 0.5], target: [0.25, 0.3, 0.5] },
        { source: [0.7, 0.2, 0.5001], target: [0.7, 0.25, 0.5] },
        { source: [0.4, 0.8, 0.4999], target: [0.4, 0.8, 0.55] },
        { source: [0.6, 0.6, 0.5], target: [0.62, 0.6, 0.48] },
      ],
      [
        [
          [0.3, 0.4, 0.5],
          [0.35199999999991005, 0.38999999999992724, 0.4779999999999543],
        ],
        [
          [0.5, 0.5, 0.5],
          [0.5179999999999907, 0.5099999999999092, 0.5020000000000208],
        ],
        [
          [0.55, 0.35, 0.5],
          [0.49300000000022, 0.4349999999997674, 0.626999999999603],
        ],
      ],
    ],
    [
      'sources 3e-6 off a plane, whose 3.4e-12 pivot the rule keeps',
      [
        { source: [0.2, 0.3, 0.5], target: [0.25, 0.3, 0.5] },
        { source: [0.7, 0.2, 0.500003], target: [0.7, 0.25, 0.5] },
        { source: [0.4, 0.8, 0.499997], target: [0.4, 0.8, 0.55] },
        { source: [0.6, 0.6, 0.5], target: [0.62, 0.6, 0.48] },
      ],
      [
        [
          [0.3, 0.4, 0.5],
          [0.3519999999970797, 0.3900000000046164, 0.4780000000061155],
        ],
        [
          [0.5, 0.5, 0.5],
          [0.5179999999990897, 0.509999999999182, 0.5019999999947978],
        ],
        [
          [0.55, 0.35, 0.5],
          [0.49300000000670846, 0.43499999998968025, 0.6269999999843325],
        ],
      ],
    ],
    [
      'sources 1e-6 off a plane, whose 3.7e-13 pivot the rule skips',
      [
        { source: [0.2, 0.3, 0.5], target: [0.25, 0.3, 0.5] },
        { source: [0.7, 0.2, 0.500001], target: [0.7, 0.25, 0.5] },
        { source: [0.4, 0.8, 0.499999], target: [0.4, 0.8, 0.55] },
        { source: [0.6, 0.6, 0.5], target: [0.62, 0.6, 0.48] },
      ],
      [
        [
          [0.3, 0.4, 0.5],
          [0.3408151151390698, 0.39932073738410856, 0.4978399218657265],
        ],
        [
          [0.5, 0.5, 0.5],
          [0.5280000944875627, 0.5016665879270311, 0.4842616776345942],
        ],
        [
          [0.55, 0.35, 0.5],
          [0.5739877164229766, 0.3675102363141862, 0.48334273522759863],
        ],
      ],
    ],
  ])(
    'keeps the version 1 transform for %s',
    (_label, controlPoints, samples) => {
      const transform = recipeRbfTransform({ controlPoints })
      for (const [color, expected] of samples)
        transform(color).forEach((value, c) =>
          expect(value).toBeCloseTo(expected[c], 9),
        )
    },
  )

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
    // eslint-disable-next-line unicorn/no-new-array -- a list with holes
    expect(recipeRbfIssues({ controlPoints: new Array(2) }, 33)).toHaveLength(2)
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

  it('owns its parameters, so a later edit by the caller changes neither the look nor its bake', () => {
    const mutable = {
      controlPoints: params.controlPoints.map(({ source, target }) => ({
        source: [...source] as [number, number, number],
        target: [...target] as [number, number, number],
      })),
    }
    const built = createRecipeLook(mutable, 5)
    if (!built.ok) throw new Error(built.issues[0].message)
    const { operator } = built.look
    if (operator.kind !== 'recipe-rbf') throw new Error('Expected a recipe.')
    const before = structuredClone(operator)
    mutable.controlPoints[0].target[0] = 0.1
    mutable.controlPoints.pop()
    expect(operator).toEqual(before)
    expect(Object.isFrozen(operator.params)).toBe(true)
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
