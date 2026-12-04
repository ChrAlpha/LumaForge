import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { RecipeControlPoint, RecipeRbfParams, RecipeRgb } from './index'
import {
  bakeRecipeRbf,
  createRecipeLook,
  createRowBandProcessor,
  createTableLook,
  displaySrgbToOklch,
  NEUTRAL_USER_COLOR_INTENT,
  oklchToDisplaySrgb,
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

function seeded(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

// Recipes whose reach runs from a small sphere to the whole cube: many
// nudges, lightness moves along gray up to black to white and back, and
// sources on the cube's faces, edges and corners, one given twice.
const reaching: Record<string, RecipeRbfParams> = {
  'nudges at 256 colors': (() => {
    const next = seeded(7)
    return {
      controlPoints: Array.from(
        { length: RECIPE_RBF_MAX_POINTS },
        (): RecipeControlPoint => {
          const source: RecipeRgb = [next(), next(), next()]
          return {
            source,
            target: source.map((value) =>
              clamp(value + (next() - 0.5) * 0.1),
            ) as unknown as RecipeRgb,
          }
        },
      ),
    }
  })(),
  'lightness moves along gray': (() => {
    const next = seeded(11)
    return {
      controlPoints: [
        { source: [0, 0, 0], target: [1, 1, 1] },
        { source: [1, 1, 1], target: [0, 0, 0] },
        ...Array.from({ length: 12 }, (): RecipeControlPoint => {
          const gray = next()
          const lifted = clamp(gray + (next() - 0.5) * 1.6)
          return {
            source: [gray, clamp(gray + (next() - 0.5) * 0.04), gray],
            target: [lifted, lifted, lifted],
          }
        }),
      ],
    }
  })(),
  'sources on the cube’s faces, edges and corners': (() => {
    const next = seeded(13)
    const controlPoints = Array.from({ length: 24 }, (): RecipeControlPoint => {
      const source = [next(), next(), next()].map((value) =>
        value < 0.35 ? 0 : value > 0.65 ? 1 : next(),
      ) as unknown as RecipeRgb
      return {
        source,
        target: source.map((value) =>
          clamp(value + (next() - 0.5) * 0.2),
        ) as unknown as RecipeRgb,
      }
    })
    return { controlPoints: [...controlPoints, controlPoints[3]] }
  })(),
}

// SHA-256 of each recipe's 33³ table, as version 1 bakes it.
const VERSION_1_TABLES: Record<string, string> = {
  'nudges at 256 colors':
    '69ccc122aba338b3ca952c2365bc9f363ffef3de3d8462e94b77b592baa4e91f',
  'lightness moves along gray':
    'e5e6f384359fc4522a8999901dda9b55f27e1d098ed0bd336cd6d4ae8c101517',
  'sources on the cube’s faces, edges and corners':
    'f7fc3a5177dda63521202f168f9fd8401d2596edac91f9b9361ac8ce8a583ef0',
}

describe('the recipe-rbf operator', () => {
  it.each([
    ['four points', 9, params],
    ...Object.entries(reaching).flatMap(([name, recipe]) =>
      ([2, 17, 33] as const).map((size) => [name, size, recipe] as const),
    ),
  ] as const)(
    'bakes its transform at every lattice node, red fastest (%s, %i³)',
    (_name, size, recipe) => {
      const data = bakeRecipeRbf(recipe, size)
      const transform = recipeRbfTransform(recipe)
      const last = size - 1
      const differing: number[] = []
      for (let b = 0; b < size; b++)
        for (let g = 0; g < size; g++)
          for (let r = 0; r < size; r++) {
            const expected = transform([r / last, g / last, b / last])
            const at = node(size, r, g, b)
            for (let c = 0; c < 3; c++)
              if (!Object.is(data[at + c], Math.fround(expected[c])))
                differing.push(at + c)
          }
      expect(differing).toEqual([])
    },
  )

  it('is the identity without control points', () => {
    const data = bakeRecipeRbf({ controlPoints: [] }, 3)
    for (let b = 0; b < 3; b++)
      for (let g = 0; g < 3; g++)
        for (let r = 0; r < 3; r++)
          expect([
            ...data.subarray(node(3, r, g, b), node(3, r, g, b) + 3),
          ]).toEqual([r / 2, g / 2, b / 2].map(Math.fround))
  })

  it('moves an isolated point onto its target and leaves colors beyond its reach as they are', () => {
    const skin: RecipeControlPoint = {
      source: [0.8, 0.6, 0.5],
      target: [0.85, 0.6, 0.45],
    }
    const transform = recipeRbfTransform({ controlPoints: [skin] })
    transform(skin.source).forEach((value, c) =>
      expect(value).toBeCloseTo(skin.target[c], 12),
    )
    // A shade of the same skin follows part of the way.
    const shade = transform([0.7, 0.5, 0.4])
    expect(shade[0]).toBeGreaterThan(0.7)
    expect(shade[2]).toBeLessThan(0.4)
    for (const far of [
      [0, 0, 0],
      [1, 1, 1],
      [0.5, 0.5, 0.5],
      [0.3, 0.5, 0.8],
      [0.25, 0.45, 0.15],
    ] as RecipeRgb[])
      expect(transform(far)).toEqual(far)
  })

  // A gray patch lifted from 0.4 to 0.55 beside a gray pinned at 0.6: both
  // reach the gray between them.
  const lift: RecipeControlPoint = {
    source: [0.4, 0.4, 0.4],
    target: [0.55, 0.55, 0.55],
  }
  const pin: RecipeControlPoint = {
    source: [0.6, 0.6, 0.6],
    target: [0.6, 0.6, 0.6],
  }

  it('changes nothing for a point given twice, beside another or alone', () => {
    expect(bakeRecipeRbf({ controlPoints: [lift, pin, pin] }, 33)).toEqual(
      bakeRecipeRbf({ controlPoints: [lift, pin] }, 33),
    )
    expect(bakeRecipeRbf({ controlPoints: [lift, lift] }, 9)).toEqual(
      bakeRecipeRbf({ controlPoints: [lift] }, 9),
    )
  })

  it('blends the points that reach a color by the version 1 weights', () => {
    // The version's own number where both points reach, from the
    // operator's derivation: a change to any literal moves it.
    const [r, g, b] = recipeRbfTransform({ controlPoints: [lift, pin] })([
      0.42, 0.42, 0.42,
    ])
    for (const channel of [r, g, b]) expect(channel).toBe(0.5668922665619142)
  })

  it('blends two near picks with different targets instead of throwing every color off', () => {
    // Two near-black picks of one screen 0.02 apart: the first lifted
    // +0.10 in OKLab lightness, the second left where it is.
    const first: RecipeRgb = [0.031, 0.045, 0.064]
    const lifted = displaySrgbToOklch(first)
    const second: RecipeRgb = [0.043, 0.057, 0.076]
    const controlPoints: RecipeControlPoint[] = [
      {
        source: first,
        target: oklchToDisplaySrgb({ ...lifted, l: lifted.l + 0.1 }),
      },
      { source: second, target: second },
    ]
    const largest = Math.max(
      ...controlPoints.flatMap(({ source, target }) =>
        target.map((value, c) => Math.abs(value - source[c])),
      ),
    )
    const size = 33
    const data = bakeRecipeRbf({ controlPoints }, size)
    for (let b = 0; b < size; b++)
      for (let g = 0; g < size; g++)
        for (let r = 0; r < size; r++) {
          const at = node(size, r, g, b)
          ;[r, g, b].forEach((index, c) => {
            const before = index / (size - 1)
            const after = data[at + c]
            expect(Math.abs(after - before)).toBeLessThanOrEqual(largest + 1e-6)
            // Nothing clips that was not on the edge already.
            if (after <= 0 || after >= 1) expect(after).toBe(before)
          })
        }
  })

  // A muted warm surface (a laptop's palm rest on the public iPhone SE
  // frame), in 8-bit codes.
  const muted: RecipeRgb = [68 / 255, 61 / 255, 54 / 255]
  const spread = (rgb: ArrayLike<number>) =>
    (Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])) * 255

  it('leaves the grays beside a muted color gray when it is desaturated', () => {
    const controlPoints: RecipeControlPoint[] = [
      { source: muted, target: [62 / 255, 62 / 255, 62 / 255] },
    ]
    const transform = recipeRbfTransform({ controlPoints })
    // A wall of gray 55 sits well within the point's reach.
    expect(spread(transform([55 / 255, 55 / 255, 55 / 255]))).toBeLessThan(1)
    const size = 33
    const data = bakeRecipeRbf({ controlPoints }, size)
    for (let index = 0; index < size; index++) {
      const at = node(size, index, index, index)
      expect(spread(data.subarray(at, at + 3))).toBeLessThan(1)
    }
  })

  it('moves no color further than the point does when a muted color is saturated', () => {
    const mean = (muted[0] + muted[1] + muted[2]) / 3
    const target = muted.map(
      (value) => mean + 2 * (value - mean),
    ) as unknown as RecipeRgb
    const move = Math.hypot(...target.map((value, c) => value - muted[c]))
    const size = 33
    const data = bakeRecipeRbf(
      { controlPoints: [{ source: muted, target }] },
      size,
    )
    for (let b = 0; b < size; b++)
      for (let g = 0; g < size; g++)
        for (let r = 0; r < size; r++) {
          const at = node(size, r, g, b)
          const moved = Math.hypot(
            data[at] - r / (size - 1),
            data[at + 1] - g / (size - 1),
            data[at + 2] - b / (size - 1),
          )
          expect(moved).toBeLessThanOrEqual(move + 1e-6)
        }
  })

  it('keeps tones rising along gray under a large shadow lift', () => {
    const gray: RecipeRgb = [0.05, 0.05, 0.05]
    const lch = displaySrgbToOklch(gray)
    const size = 33
    const data = bakeRecipeRbf(
      {
        controlPoints: [
          {
            source: gray,
            target: oklchToDisplaySrgb({ ...lch, l: lch.l + 0.25 }),
          },
        ],
      },
      size,
    )
    for (let index = 1; index < size; index++) {
      const below = node(size, index - 1, index - 1, index - 1)
      const here = node(size, index, index, index)
      for (let c = 0; c < 3; c++)
        expect(data[here + c]).toBeGreaterThan(data[below + c])
    }
  })

  // The version's own tables: a change to any literal or to the order of
  // its arithmetic moves them.
  it.each(Object.entries(reaching))(
    'bakes the version 1 table (%s)',
    (name, recipe) => {
      const table = bakeRecipeRbf(recipe, 33)
      expect(
        createHash('sha256').update(new Uint8Array(table.buffer)).digest('hex'),
      ).toBe(VERSION_1_TABLES[name])
    },
  )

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
