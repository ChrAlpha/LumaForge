// @vitest-environment node
import type { Look, RecipeRbfParams } from '@lumaforge/luma-color-runtime'
import {
  createRecipeLook,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import {
  colorGraphIdentity,
  fingerprintColorGraph,
} from './color-graph-descriptor'
import { checkColorGraphIdentity } from './color-graph-validation'
import { tableLook } from './look.fixture'
import {
  fingerprintLook,
  IdentifiedLook,
  lookIdentity,
  lookSha256FromDescriptor,
} from './look-identity'
import { parseLookRecord } from './look-record'

type Json = Record<string, any>

const params: RecipeRbfParams = {
  controlPoints: [
    { source: [0.8, 0.3, 0.2], target: [0.85, 0.35, 0.18] },
    { source: [0.2, 0.4, 0.7], target: [0.15, 0.42, 0.75] },
    { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.47] },
  ],
}

function recipe(p = params, size = 17): Look {
  const built = createRecipeLook(p, size)
  if (!built.ok) throw new Error(built.issues[0].message)
  return built.look
}

function identityOf(look: Look): Json {
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    intensity: 1,
    look,
  })
  if (!graph.supported) throw new Error(graph.message)
  return JSON.parse(JSON.stringify(colorGraphIdentity(graph))) as Json
}

function issuesOf(identity: unknown): string[] {
  const issues: string[] = []
  checkColorGraphIdentity(identity, 'color_graph', (path, message) =>
    issues.push(`${path}: ${message}`),
  )
  return issues
}

function edited(edit: (step: Json) => void) {
  const identity = identityOf(recipe())
  const step = identity.descriptor.steps.find(
    (candidate: Json) => candidate.kind === 'lut3d',
  )
  edit(step)
  identity.fingerprint = fingerprintColorGraph(identity.descriptor as never)
  return identity
}

describe('a recipe look identity', () => {
  it('records its parameters, not its baked table', () => {
    const look = recipe()
    const record = lookIdentity(look)
    expect(record.operator).toEqual({
      kind: 'recipe-rbf',
      operator_version: 1,
      size: 17,
      params: {
        control_points: params.controlPoints.map(({ source, target }) => ({
          source: [...source],
          target: [...target],
        })),
      },
    })
    const rebaked: Look = {
      ...look,
      operator: {
        ...look.operator,
        data: look.operator.data.map((v) => v / 2),
      },
    }
    expect(fingerprintLook(lookIdentity(rebaked))).toBe(fingerprintLook(record))
    expect(
      fingerprintLook(
        lookIdentity(
          recipe({
            controlPoints: [
              ...params.controlPoints.slice(0, 2),
              { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.46] },
            ],
          }),
        ),
      ),
    ).not.toBe(fingerprintLook(record))
    expect(new IdentifiedLook(look).lookSha256).toBe(fingerprintLook(record))
  })

  it('round-trips through descriptor v4 to the same look hash', () => {
    const look = recipe()
    const identity = identityOf(look)
    expect(identity.descriptor.descriptor_version).toBe(4)
    expect(
      identity.descriptor.steps.find((step: Json) => step.kind === 'lut3d'),
    ).toEqual({
      kind: 'lut3d',
      operator: 'recipe-rbf',
      operator_version: 1,
      size: 17,
      params: {
        control_points: params.controlPoints.map(({ source, target }) => ({
          source: [...source],
          target: [...target],
        })),
      },
    })
    expect(issuesOf(identity)).toEqual([])
    expect(lookSha256FromDescriptor(identity.descriptor)).toBe(
      new IdentifiedLook(look).lookSha256,
    )
  })

  it.each([
    [
      'a table digest on a recipe step',
      (step: Json) => {
        step.data_sha256 = '0'.repeat(64)
      },
      'color_graph.descriptor.steps.10.data_sha256',
    ],
    [
      'a control point outside [0, 1]',
      (step: Json) => {
        step.params.control_points[1].target[2] = 1.2
      },
      'color_graph.descriptor.steps.10.params.control_points.1.target',
    ],
    [
      'more than 256 control points',
      (step: Json) => {
        step.params.control_points = Array.from({ length: 257 }).fill({
          source: [0, 0, 0],
          target: [0, 0, 0],
        })
      },
      'color_graph.descriptor.steps.10.params.control_points',
    ],
    [
      'a size outside 2–65',
      (step: Json) => {
        step.size = 66
      },
      'color_graph.descriptor.steps.10.size',
    ],
    [
      'an unknown operator',
      (step: Json) => {
        step.operator = 'recipe-rbf-2'
      },
      'color_graph.descriptor.steps.10.operator',
    ],
  ])('refuses %s', (_label, edit, path) => {
    expect(
      issuesOf(edited(edit)).map((issue) => issue.split(':')[0]),
    ).toContain(path)
  })

  it('refuses a table step without its digest', () => {
    const built = createRecipeLook(params, 17)
    if (!built.ok) throw new Error('recipe')
    const identity = identityOf({
      ...built.look,
      operator: {
        kind: 'table3d',
        size: 17,
        domainMin: [0, 0, 0],
        domainMax: [1, 1, 1],
        data: built.look.operator.data,
      },
    })
    const step = identity.descriptor.steps.find(
      (candidate: Json) => candidate.kind === 'lut3d',
    )
    delete step.data_sha256
    identity.fingerprint = fingerprintColorGraph(identity.descriptor as never)
    expect(issuesOf(identity).map((issue) => issue.split(':')[0])).toContain(
      'color_graph.descriptor.steps.10.data_sha256',
    )
  })

  it('reads a shareable recipe record and refuses one with another contract or a table digest', () => {
    const look = recipe()
    const identity = lookIdentity(look)
    const record = {
      schema: 'lumaforge.look.v1',
      look_sha256: fingerprintLook(identity),
      title: 'Recipe',
      identity,
      provenance: {
        source: {
          kind: 'file',
          format: 'recipe',
          filename: 'recipe.json',
          sha256: '0'.repeat(64),
        },
        contract_source: 'format-rule',
        assumptions: [],
      },
    }
    expect(parseLookRecord(record)).toEqual({ ok: true, record })
    const technical = {
      ...identity,
      contract: { ...identity.contract, role: 'technical-output' as const },
    }
    expect(
      parseLookRecord({
        ...record,
        identity: technical,
        look_sha256: fingerprintLook(technical),
      }),
    ).toMatchObject({
      ok: false,
      issues: [
        {
          path: 'look.identity.operator',
          message: 'a recipe look maps display sRGB to display sRGB.',
        },
      ],
    })
    const hashed = {
      ...identity,
      operator: { ...identity.operator, data_sha256: '0'.repeat(64) },
    }
    expect(
      parseLookRecord({
        ...record,
        identity: hashed,
        look_sha256: fingerprintLook(hashed),
      }),
    ).toMatchObject({
      ok: false,
      issues: [{ path: 'look.identity.operator.data_sha256' }],
    })
  })

  it('ties a recipe operator to a recipe source and its format rule', () => {
    const identity = lookIdentity(recipe())
    const source = {
      kind: 'file',
      format: 'recipe',
      filename: 'recipe.json',
      sha256: '0'.repeat(64),
    }
    const record = {
      schema: 'lumaforge.look.v1',
      look_sha256: fingerprintLook(identity),
      title: 'Recipe',
      identity,
      provenance: { source, contract_source: 'format-rule', assumptions: [] },
    }
    const table = lookIdentity(tableLook())
    const paths = (value: unknown) => {
      const result = parseLookRecord(value)
      return result.ok ? [] : result.issues.map((issue) => issue.path)
    }
    expect(
      paths({
        ...record,
        identity: table,
        look_sha256: fingerprintLook(table),
      }),
    ).toEqual(['look.identity.operator.kind'])
    expect(
      paths({
        ...record,
        provenance: {
          ...record.provenance,
          source: { ...source, format: 'cube', filename: 'recipe.cube' },
        },
      }),
    ).toEqual(['look.identity.operator.kind'])
    expect(
      paths({
        ...record,
        provenance: { ...record.provenance, contract_source: 'user' },
      }),
    ).toEqual(['look.provenance'])
    expect(
      paths({
        ...record,
        provenance: {
          ...record.provenance,
          assumptions: ['input-range-assumed-full'],
        },
      }),
    ).toEqual(['look.provenance'])
  })
})
