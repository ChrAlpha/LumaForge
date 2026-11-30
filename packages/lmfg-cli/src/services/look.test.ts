// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { LookContract } from '@lumaforge/luma-color-runtime'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { parseRenderParams } from '../schemas/params'
import { captureCliRenderGraph } from './color-graph'
import { inspectLook, loadLookFile, resolveFileLook } from './look'

function cube(lines: string[]): string {
  const size = 17
  const rows: string[] = []
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1)
        rows.push(`${r / 16} ${g / 16} ${b / 16}`)
    }
  }
  return [...lines, `LUT_3D_SIZE ${size}`, ...rows].join('\n')
}

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lmfg-lut-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** A recorded contract in the CLI's snake-case contract input. */
function inputOf({ role, input, output }: LookContract) {
  return {
    role,
    input_gamut: input.gamut,
    input_transfer: input.transfer,
    input_range: input.range,
    output_gamut: output.gamut,
    output_transfer: output.transfer,
    output_range: output.range,
  }
}

async function loadTable(path: string, cwd: string) {
  const loaded = await loadLookFile(path, cwd)
  if (loaded.format === 'recipe') throw new Error(`${path} is a recipe.`)
  return loaded
}

describe('look source contracts', () => {
  it('refuses a render when its CUBE samples differ from the confirmed look', async () => {
    await writeFile(
      join(dir, 'display.cube'),
      cube([
        '# LUMAFORGE_INPUT_PROFILE=display-srgb',
        '# LUMAFORGE_ROLE=display-look',
      ]),
    )
    const lut = resolveFileLook(await loadLookFile('display.cube', dir))
    const params = parseRenderParams({})
    const exposure = { ev: 0, multiplier: 1, source: 'user' as const }
    const snapshot = captureCliRenderGraph(params, lut, exposure)
    lut.look.operator.data[0] = 0.25
    expect(
      snapshot.graph.steps.find((step) => step.kind === 'lut3d')!.data[0],
    ).toBe(0)
    expect(() => captureCliRenderGraph(params, lut, exposure)).toThrow(
      expect.objectContaining({
        code: 'hash.mismatch',
        details: expect.objectContaining({ reason: 'input-changed' }),
      }),
    )
  })
  it.each([
    ['LUMAFORGE_INPUT_PROFILE=bogus', 'LUMAFORGE_INPUT_PROFILE'],
    ['LUMAFORGE_OUTPUT_RANGE=', 'LUMAFORGE_OUTPUT_RANGE'],
  ])(
    'reports the invalid metadata field through inspection, inference and render admission',
    async (invalid, field) => {
      await writeFile(
        join(dir, 'bad.cube'),
        cube([
          '# LUMAFORGE_ROLE=display-look',
          '# LUMAFORGE_INPUT_GAMUT=srgb-rec709',
          '# LUMAFORGE_INPUT_TRANSFER=srgb',
          '# LUMAFORGE_INPUT_RANGE=full',
          `# ${invalid}`,
        ]),
      )
      const loaded = await loadLookFile('bad.cube', dir)
      expect(inspectLook(loaded)).toMatchObject({
        resolution: { kind: 'unknown' },
        valid: false,
        validation_errors: expect.arrayContaining([
          expect.stringContaining(field),
        ]),
      })
      expect(inspectLook(loaded).look_sha256).toBeNull()
      expect(() => resolveFileLook(loaded)).toThrow(
        expect.objectContaining({
          code: 'look.contract.incomplete',
          message: expect.stringContaining(field),
        }),
      )
      const supplied = {
        role: 'display-look',
        input_profile: 'unregistered',
        input_gamut: 'srgb-rec709',
        input_transfer: 'srgb',
        input_range: 'full',
      } as const
      expect(() => resolveFileLook(loaded, supplied)).toThrow(
        expect.objectContaining({ code: 'look.contract.invalid' }),
      )
      expect(
        resolveFileLook(loaded, {
          role: 'display-look',
          input_profile: 'display-srgb',
        }).record.provenance.contract_source,
      ).toBe('user')
    },
  )

  it('confirms a contract from LUMAFORGE_ metadata comments', async () => {
    await writeFile(
      join(dir, 'vlog.cube'),
      cube([
        'TITLE "VLog to 709"',
        '# LUMAFORGE_ROLE=combined-look-output',
        '# LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
        '# LUMAFORGE_OUTPUT_GAMUT=srgb-rec709',
        '# LUMAFORGE_OUTPUT_TRANSFER=bt709',
        '# LUMAFORGE_OUTPUT_RANGE=full',
      ]),
    )
    const loaded = await loadLookFile('vlog.cube', dir)
    expect(loaded.sha256).toMatch(/^[0-9a-f]{64}$/)
    const resolved = resolveFileLook(loaded)
    expect(resolved.record.provenance.contract_source).toBe('file-metadata')
    expect(resolved.record).toMatchObject({
      look_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      provenance: {
        source: {
          kind: 'file',
          format: 'cube',
          filename: 'vlog.cube',
          sha256: loaded.sha256,
        },
      },
    })
    expect(inspectLook(loaded).look_sha256).toBe(resolved.record.look_sha256)
  })

  it('reports recommendations and fails closed without a contract', async () => {
    await writeFile(
      join(dir, 'slog3.cube'),
      cube(['TITLE "Sony S-Gamut3.Cine S-Log3 to Rec709"']),
    )
    const loaded = await loadLookFile('slog3.cube', dir)
    const inferred = inspectLook(loaded)
    expect(inferred.look_sha256).toBeNull()
    expect(inferred.resolution.kind).toBe('recommended')
    expect(inferred.candidates[0]).toMatchObject({
      role: 'combined-look-output',
      input_profile: 'sony-sgamut3cine-slog3',
    })
    expect(() => resolveFileLook(loaded)).toThrow(
      expect.objectContaining({
        code: 'look.contract.incomplete',
        exitCode: 4,
      }),
    )
    const resolved = resolveFileLook(loaded, inferred.candidates[0])
    expect(resolved.record.provenance.contract_source).toBe('user')
    expect(resolved.look.contract.input.transfer).toBe('s-log3')
  })

  it('validates explicit contracts and explains issues', async () => {
    await writeFile(join(dir, 'x.cube'), cube(['TITLE "x"']))
    const loaded = await loadLookFile('x.cube', dir)
    const ok = resolveFileLook(loaded, {
      role: 'display-look',
      input_gamut: 'srgb-rec709',
      input_transfer: 'srgb',
      input_range: 'full',
    })
    expect(ok.look.contract.role).toBe('display-look')
    expect(() =>
      resolveFileLook(loaded, {
        role: 'scene-creative',
        input_gamut: 'v-gamut',
        input_transfer: 'v-log',
      }),
    ).toThrow(expect.objectContaining({ code: 'look.contract.invalid' }))
  })

  it('rejects non-cube files and parse failures with argument errors', async () => {
    await writeFile(join(dir, 'a.txt'), 'nope')
    await writeFile(join(dir, 'broken.cube'), 'TITLE "b"\nLUT_3D_SIZE 2\n0 0 0')
    await expect(loadLookFile('a.txt', dir)).rejects.toMatchObject({
      code: 'look.format_unsupported',
    })
    await expect(loadLookFile('broken.cube', dir)).rejects.toMatchObject({
      code: 'look.parse_failed',
      exitCode: 2,
    })
    await expect(loadLookFile('missing.cube', dir)).rejects.toMatchObject({
      code: 'file.not_found',
    })
  })
  it('carries the confirmed metadata contract into the LUT data it renders', async () => {
    await writeFile(
      join(dir, 'vlog.cube'),
      cube([
        'TITLE "VLog to 709"',
        '# LUMAFORGE_ROLE=combined-look-output',
        '# LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
        '# LUMAFORGE_OUTPUT_GAMUT=srgb-rec709',
        '# LUMAFORGE_OUTPUT_TRANSFER=bt709',
        '# LUMAFORGE_OUTPUT_RANGE=full',
      ]),
    )
    const loaded = await loadLookFile('vlog.cube', dir)
    const resolved = resolveFileLook(loaded)
    expect(resolved.look.contract.input.transfer).toBe('v-log')
  })

  it('renders an explicit contract over the metadata contract', async () => {
    await writeFile(
      join(dir, 'display.cube'),
      cube([
        'TITLE "Display look"',
        '# LUMAFORGE_INPUT_PROFILE=display-srgb',
        '# LUMAFORGE_ROLE=display-look',
      ]),
    )
    const loaded = await loadLookFile('display.cube', dir)
    expect(resolveFileLook(loaded).look.contract.role).toBe('display-look')

    const resolved = resolveFileLook(loaded, {
      role: 'combined-look-output',
      input_profile: 'panasonic-vgamut-vlog',
      output_gamut: 'srgb-rec709',
      output_transfer: 'bt709',
      output_range: 'full',
    })
    expect(resolved.record.provenance.contract_source).toBe('user')
    expect(resolved.look.contract.output).toEqual({
      gamut: 'srgb-rec709',
      transfer: 'bt709',
      range: 'full',
    })
    expect(resolved.look.contract.input).toEqual({
      gamut: 'v-gamut',
      transfer: 'v-log',
      range: 'full',
    })
  })

  it('preserves registered and custom input signals in explicit contracts', async () => {
    await writeFile(join(dir, 'x.cube'), cube(['TITLE "x"']))
    const loaded = await loadLookFile('x.cube', dir)
    const output = {
      output_gamut: 'srgb-rec709',
      output_transfer: 'bt709',
      output_range: 'full',
    } as const
    const registered = resolveFileLook(loaded, {
      role: 'combined-look-output',
      input_gamut: 's-gamut3-cine',
      input_transfer: 's-log3',
      input_range: 'full',
      ...output,
    })
    expect(registered.look.contract.input.gamut).toBe('s-gamut3-cine')
    expect(registered.look.contract.input.transfer).toBe('s-log3')

    const unregistered = resolveFileLook(loaded, {
      role: 'combined-look-output',
      input_gamut: 'v-gamut',
      input_transfer: 's-log3',
      input_range: 'full',
      ...output,
    })
    expect(unregistered.look.contract.input.gamut).toBe('v-gamut')
  })

  it('refuses a LUT whose metadata targets an unsupported output space', async () => {
    await writeFile(
      join(dir, 'cineon.cube'),
      cube(['TITLE "Sony S-Log3 to Cineon"']),
    )
    const loaded = await loadTable('cineon.cube', dir)
    expect(loaded.table.profileResolution.kind).toBe('unsupported-output')
    expect(() => resolveFileLook(loaded)).toThrow(
      expect.objectContaining({ code: 'look.contract.unsupported_output' }),
    )
    expect(inspectLook(loaded)).toMatchObject({
      look_sha256: null,
      contract: null,
    })
  })

  it('refuses an unencodable output transfer apart from an unstated output range', async () => {
    await writeFile(join(dir, 'x.cube'), cube(['TITLE "x"']))
    const loaded = await loadLookFile('x.cube', dir)
    const contract = {
      role: 'combined-look-output',
      input_profile: 'sony-sgamut3cine-slog3',
      output_gamut: 'srgb-rec709',
    } as const
    expect(() =>
      resolveFileLook(loaded, {
        ...contract,
        output_transfer: 'linear',
        output_range: 'full',
      }),
    ).toThrow(
      expect.objectContaining({ code: 'look.contract.unsupported_output' }),
    )
    expect(() =>
      resolveFileLook(loaded, {
        ...contract,
        output_transfer: 'bt709',
        output_range: 'unknown',
      }),
    ).toThrow(expect.objectContaining({ code: 'look.contract.incomplete' }))
  })

  it('replays the effective input range from the descriptor', async () => {
    await writeFile(join(dir, 'vlog.cube'), cube(['TITLE "V-Log to Rec709"']))
    const loaded = await loadLookFile('vlog.cube', dir)
    const resolved = resolveFileLook(loaded, {
      role: 'combined-look-output',
      input_profile: 'panasonic-vgamut-vlog',
      output_gamut: 'srgb-rec709',
      output_transfer: 'bt709',
      output_range: 'full',
    })
    expect(resolved.look.contract.input.range).toBe('full')

    const assumed = resolveFileLook(loaded, {
      role: 'combined-look-output',
      input_profile: 'panasonic-vgamut-vlog',
      input_range: 'unknown',
      output_gamut: 'srgb-rec709',
      output_transfer: 'bt709',
      output_range: 'full',
    })
    expect(assumed.record.provenance.assumptions).toEqual([
      'input-range-assumed-full',
    ])
    expect(assumed.look.contract.input.range).toBe('full')
    expect(assumed.record.identity).toEqual(resolved.record.identity)
    const replayed = resolveFileLook(loaded, inputOf(assumed.look.contract))
    expect(replayed.record.identity).toEqual(assumed.record.identity)
  })
  it('directs a table changed after parsing to file repair', async () => {
    await writeFile(join(dir, 'invalid.cube'), cube([]))
    const loaded = await loadTable('invalid.cube', dir)
    loaded.table.domainMax[0] = loaded.table.domainMin[0]
    expect(() =>
      resolveFileLook(loaded, {
        role: 'display-look',
        input_profile: 'display-srgb',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'look.parse_failed',
        retryable: false,
        suggestedNextActions: [expect.stringMatching(/repair or replace/i)],
      }),
    )
  })
})

const recipeDocument = {
  schema: 'lumaforge.recipe.v1',
  size: 9,
  control_points: [
    { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] },
    { source: [0.2, 0.4, 0.7], target: [0.16, 0.42, 0.74] },
  ],
}
const srgb = { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' }

describe('recipe look sources', () => {
  it('reads a recipe by its extension or declared format, under its format rule', async () => {
    await writeFile(join(dir, 'Warm.json'), JSON.stringify(recipeDocument))
    await writeFile(join(dir, 'warm.txt'), JSON.stringify(recipeDocument))
    const named = await loadLookFile('Warm.json', dir)
    const declared = await loadLookFile('warm.txt', dir, { format: 'recipe' })
    expect(named.format).toBe('recipe')
    const resolved = resolveFileLook(named)
    expect(resolved.look.operator).toMatchObject({
      kind: 'recipe-rbf',
      size: 9,
    })
    expect(resolved.record).toMatchObject({
      title: 'Warm',
      identity: {
        contract: { role: 'display-look', input: srgb, output: srgb },
        operator: { kind: 'recipe-rbf', operator_version: 1, size: 9 },
      },
      provenance: {
        source: { kind: 'file', format: 'recipe', filename: 'Warm.json' },
        contract_source: 'format-rule',
        assumptions: [],
      },
    })
    expect(resolveFileLook(declared).record.look_sha256).toBe(
      resolved.record.look_sha256,
    )
    expect(inspectLook(named)).toMatchObject({
      format: 'recipe',
      contract_source: 'format-rule',
      title: 'Warm',
      size: 9,
      domain_min: [0, 0, 0],
      domain_max: [1, 1, 1],
      valid: true,
      resolution: { kind: 'confirmed' },
      candidates: [inputOf(resolved.look.contract)],
      look_sha256: resolved.record.look_sha256,
    })
  })

  it('accepts its own contract and refuses another', async () => {
    await writeFile(join(dir, 'warm.json'), JSON.stringify(recipeDocument))
    const loaded = await loadLookFile('warm.json', dir)
    const { look, record } = resolveFileLook(loaded)
    expect(resolveFileLook(loaded, inputOf(look.contract)).record).toEqual(
      record,
    )
    expect(
      resolveFileLook(loaded, {
        role: 'display-look',
        input_profile: 'display-srgb',
      }).record,
    ).toEqual(record)
    expect(() =>
      resolveFileLook(loaded, {
        ...inputOf(look.contract),
        output_gamut: 'display-p3',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'look.contract.invalid',
        details: {
          candidates: [
            {
              ...inputOf(look.contract),
              input_profile: 'display-srgb',
            },
          ],
        },
      }),
    )
  })

  it('names the members of a malformed recipe', async () => {
    await writeFile(
      join(dir, 'bad.json'),
      JSON.stringify({
        ...recipeDocument,
        control_points: [{ source: [0, 0, 2], target: [0, 0, 0] }],
      }),
    )
    await expect(loadLookFile('bad.json', dir)).rejects.toMatchObject({
      code: 'look.parse_failed',
      details: {
        issues: [expect.stringMatching(/^control_points\.0\.source/)],
      },
    })
  })
})
