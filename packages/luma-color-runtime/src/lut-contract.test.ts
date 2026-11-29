import { describe, expect, it } from 'vitest'

import { validateLookContract } from './look'
import {
  buildStoredContractSelection,
  describeContractInput,
  hasCompleteOutputContract,
  hasDisplayLikeInput,
  isLUTRole,
  isSignalRange,
  mapProfileLUTContract,
  resolveColorGamutId,
  resolveTransferFunctionId,
  toLUTContractSelection,
} from './lut-contract'
import {
  getColorGamut,
  getLUTColorProfile,
  getTransferFunction,
} from './registry'
import type { LUTContractSelection, StoredLUTContractSelection } from './types'

type DisplayLabelField =
  'inputGamut' | 'inputTransfer' | 'outputGamut' | 'outputTransfer'

// buildStoredContractSelection re-resolves gamut and transfer through the
// alias tables, so selections from untyped sources (persisted JSON, JS
// callers) that still carry display labels normalize to canonical ids. The
// published selection type stays canonical-only; only this test casts.
function withDisplayLabels(
  selection: Omit<LUTContractSelection, DisplayLabelField> &
    Partial<Record<DisplayLabelField, string>>,
): LUTContractSelection {
  return selection as LUTContractSelection
}

describe('generic LUT contract validation', () => {
  it('normalizes gamut and transfer aliases', () => {
    expect(resolveColorGamutId('S-Gamut3.Cine')).toBe('s-gamut3-cine')
    expect(resolveTransferFunctionId('S-Log3')).toBe('s-log3')
  })

  it('validates role and signal range values', () => {
    expect(isLUTRole('combined-look-output')).toBe(true)
    expect(isLUTRole('monitoring')).toBe(false)
    expect(isSignalRange('legal')).toBe(true)
    expect(isSignalRange('limited')).toBe(false)
  })

  it('allows display-look only for display-like input', () => {
    expect(
      hasDisplayLikeInput({
        inputGamut: 'srgb-rec709',
        inputTransfer: 'gamma24',
      }),
    ).toBe(true)
    expect(
      buildStoredContractSelection({
        role: 'display-look',
        inputGamut: 's-gamut3-cine',
        inputTransfer: 's-log3',
        inputRange: 'full',
      }),
    ).toEqual({
      ok: false,
      issues: [
        {
          code: 'unsupported-contract',
          message: 'Display-look LUT input must be display-like.',
          field: 'role',
        },
      ],
    })
  })

  it.each([
    ['srgb-rec709', 'gamma18'],
    ['srgb-rec709', 'gamma22'],
    ['srgb-rec709', 'rec2020'],
    ['adobe-rgb', 'srgb'],
  ] as const)(
    'keeps RGBTable space %s / %s in the registry until display looks can execute it',
    (gamut, transfer) => {
      expect(getColorGamut(gamut)?.id).toBe(gamut)
      expect(getTransferFunction(transfer)?.id).toBe(transfer)
      expect(
        hasDisplayLikeInput({ inputGamut: gamut, inputTransfer: transfer }),
      ).toBe(false)
      const space = { gamut, transfer, range: 'full' } as const
      const srgb = {
        gamut: 'srgb-rec709',
        transfer: 'srgb',
        range: 'full',
      } as const
      for (const [input, output] of [
        [space, srgb],
        [srgb, space],
      ]) {
        const signals = {
          inputGamut: input.gamut,
          inputTransfer: input.transfer,
          inputRange: input.range,
          outputGamut: output.gamut,
          outputTransfer: output.transfer,
          outputRange: output.range,
        }
        expect(
          buildStoredContractSelection({ role: 'display-look', ...signals }).ok,
        ).toBe(false)
        expect(
          validateLookContract({ role: 'display-look', input, output }),
        ).toMatchObject([{ code: 'unsupported-contract' }])
        expect(
          buildStoredContractSelection({ role: 'technical-output', ...signals })
            .ok,
        ).toBe(true)
        expect(
          validateLookContract({ role: 'technical-output', input, output }),
        ).toEqual([])
      }
    },
  )

  it.each(['srgb', 'bt709', 'gamma24'] as const)(
    'preserves a stored display look with %s input and explicit output',
    (inputTransfer) => {
      expect(
        buildStoredContractSelection({
          role: 'display-look',
          inputGamut: 'srgb-rec709',
          inputTransfer,
          inputRange: 'full',
          outputGamut: 'rec2020',
          outputTransfer: 'gamma24',
          outputRange: 'full',
        }),
      ).toMatchObject({
        ok: true,
        value: {
          inputTransfer,
          outputGamut: 'rec2020',
          outputTransfer: 'gamma24',
        },
      })
    },
  )

  it('requires complete output contracts for non-display roles', () => {
    expect(
      hasCompleteOutputContract({
        outputGamut: 'srgb-rec709',
        outputTransfer: 'bt709',
      }),
    ).toBe(false)
    expect(
      buildStoredContractSelection(
        withDisplayLabels({
          role: 'scene-creative',
          inputGamut: 'S-Gamut3.Cine',
          inputTransfer: 'S-Log3',
          inputRange: 'full',
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [
        ...['outputGamut', 'outputTransfer', 'outputRange'].map((field) => ({
          code: 'unsupported-contract',
          field,
          message: `The scene-creative declaration requires ${field}.`,
        })),
      ],
    })
  })

  it('builds a persistable combined-output contract', () => {
    expect(
      buildStoredContractSelection(
        withDisplayLabels({
          role: 'combined-look-output',
          inputGamut: 'S-Gamut3.Cine',
          inputTransfer: 'S-Log3',
          inputRange: 'legal',
          outputGamut: 'Rec.709',
          outputTransfer: 'Gamma 2.4',
          outputRange: 'full',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        inputProfile: 'sony-sgamut3cine-slog3',
        role: 'combined-look-output',
        inputGamut: 's-gamut3-cine',
        inputTransfer: 's-log3',
        inputRange: 'legal',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'gamma24',
        outputRange: 'full',
      },
    })
  })

  it('lists every reason a selection cannot be stored', () => {
    const refused = buildStoredContractSelection(
      withDisplayLabels({
        inputProfile: 'sony-sgamut3cine-slog3',
        role: 'display-look',
        inputGamut: 'Rec.709',
        inputTransfer: 'S-Log3',
        outputGamut: 'Rec.709',
      }),
    )
    expect(refused).toEqual({
      ok: false,
      issues: [
        {
          code: 'unsupported-contract',
          message: 'Input gamut conflicts with the input profile.',
          field: 'inputGamut',
        },
        {
          code: 'unsupported-contract',
          message: 'Display-look LUT input must be display-like.',
          field: 'role',
        },
        ...['outputTransfer', 'outputRange'].map((field) => ({
          code: 'unsupported-contract',
          field,
          message: `The display-look declaration requires ${field}.`,
        })),
      ],
    })
    expect(
      buildStoredContractSelection(
        withDisplayLabels({ role: 'monitoring' as never }),
      ),
    ).toMatchObject({
      ok: false,
      issues: [
        { message: 'LUT role is unsupported.' },
        { message: expect.stringMatching(/^Input gamut is missing/) },
        { message: expect.stringMatching(/^Input transfer is missing/) },
        { message: expect.stringMatching(/^Input range is missing/) },
      ],
    })
  })

  it('names a stored contract profile by its canonical input profile, or by its input when it names none', () => {
    const contract: StoredLUTContractSelection = {
      inputProfile: 'sony-sgamut3cine-slog3',
      role: 'combined-look-output',
      inputGamut: 's-gamut3-cine',
      inputTransfer: 's-log3',
      inputRange: 'full',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'bt709',
      outputRange: 'full',
    }

    expect(describeContractInput(contract)).toEqual({
      id: 'sony-sgamut3cine-slog3',
      label: 'Sony S-Gamut3.Cine / S-Log3',
    })
    expect(
      describeContractInput({
        ...contract,
        inputProfile: 'S-Gamut3.Cine S-Log3',
      }).id,
    ).toBe('sony-sgamut3cine-slog3')

    const { inputProfile: _named, ...unnamed } = contract
    expect(describeContractInput(unnamed)).toMatchObject({
      id: 's-gamut3-cine-s-log3',
      label: 's-gamut3-cine / s-log3',
    })
  })

  it('round-trips resolved profiles into editable selections', () => {
    const profile = getLUTColorProfile('sony-sgamut3cine-slog3')
    expect(profile).toBeDefined()

    const selection = toLUTContractSelection(profile!)

    expect(selection).toStrictEqual({
      inputProfile: 'sony-sgamut3cine-slog3',
      role: 'scene-creative',
      inputGamut: 's-gamut3-cine',
      inputTransfer: 's-log3',
      inputRange: 'full',
    })
  })
})

describe('trusted LUT metadata mapping', () => {
  it.each([
    { outputRange: '' },
    { outputRange: null },
    { output: { gamut: undefined } },
    { output: {} },
    { outputGamut: false },
    { inputProfile: 'not-registered' },
    { input: null },
    { input: { transfer: 'bogus' }, inputTransfer: 'srgb' },
  ])(
    'keeps malformed catalog declarations out of the implied display contract',
    (fields) => {
      expect(
        mapProfileLUTContract({
          intent: 'display-look',
          inputGamut: 'srgb-rec709',
          inputTransfer: 'srgb',
          ...fields,
        }).ok,
      ).toBe(false)
    },
  )

  it('maps trusted online metadata without filename or comment authority', () => {
    const result = mapProfileLUTContract({
      filename: 'Display_sRGB.cube',
      comments: ['LUMAFORGE_INPUT_PROFILE=display-srgb'],
      intent: 'look',
      input: { gamut: 'S-Gamut3.Cine', transfer: 'S-Log3' },
      output: { gamut: 'Rec.709', transfer: 'Gamma 2.4', range: 'legal' },
    })

    expect(result).toEqual({
      ok: true,
      value: {
        inputProfile: 'sony-sgamut3cine-slog3',
        role: 'combined-look-output',
        inputGamut: 's-gamut3-cine',
        inputTransfer: 's-log3',
        inputRange: 'full',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'gamma24',
        outputRange: 'legal',
      },
    })
  })

  it('treats trusted display-look metadata with non-display input and complete output as combined output', () => {
    const result = mapProfileLUTContract({
      intent: 'display-look',
      inputGamut: 'sony-s-gamut3-cine',
      inputTransfer: 'sony-s-log3',
      outputGamut: 'rec709',
      outputTransfer: 'srgb',
    })

    expect(result).toEqual({
      ok: true,
      value: {
        inputProfile: 'sony-sgamut3cine-slog3',
        role: 'combined-look-output',
        inputGamut: 's-gamut3-cine',
        inputTransfer: 's-log3',
        inputRange: 'full',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
  })

  it('maps combined-look-output intent to a complete output contract', () => {
    const result = mapProfileLUTContract({
      intent: 'combined-look-output',
      input: { gamut: 'arri-wide-gamut-3', transfer: 'logc3' },
      output: { gamut: 'rec709', transfer: 'gamma24' },
    })

    expect(result).toEqual({
      ok: true,
      value: {
        role: 'combined-look-output',
        inputProfile: 'arri-awg3-logc3',
        inputGamut: 'arri-wide-gamut-3',
        inputTransfer: 'logc3',
        inputRange: 'full',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'gamma24',
        outputRange: 'full',
      },
    })
  })

  it.each([
    ['display-look', 'display-look'],
    ['technical-output', 'technical-output'],
    ['scene-creative', 'scene-creative'],
  ] as const)('maps %s intent to the same role', (intent, role) => {
    const result = mapProfileLUTContract({
      intent,
      input: { gamut: 'rec709', transfer: 'srgb' },
      output: { gamut: 'rec709', transfer: 'gamma24' },
    })

    expect(result).toMatchObject({ ok: true, value: { role } })
  })

  it('accepts flat R2 display-look metadata without output for display-like input', () => {
    const result = mapProfileLUTContract({
      intent: 'display-look',
      inputGamut: 'rec709',
      inputTransfer: 'srgb',
    })

    expect(result).toEqual({
      ok: true,
      value: {
        role: 'display-look',
        inputProfile: 'display-srgb',
        inputGamut: 'srgb-rec709',
        inputTransfer: 'srgb',
        inputRange: 'full',
        outputGamut: undefined,
        outputTransfer: undefined,
        outputRange: undefined,
      },
    })
  })

  it('rejects flat R2 display-look metadata without output for camera log input', () => {
    const result = mapProfileLUTContract({
      intent: 'display-look',
      inputGamut: 'arri-wide-gamut-3',
      inputTransfer: 'arri-logc3',
    })

    expect(result).toMatchObject({
      ok: false,
      issues: [{ code: 'unsupported-contract' }],
    })
  })

  it('maps legacy look intent to combined-look-output with output metadata', () => {
    const result = mapProfileLUTContract({
      intent: 'look',
      input: { gamut: 'arri-wide-gamut-3', transfer: 'logc3' },
      output: { gamut: 'rec709', transfer: 'gamma24', range: 'legal' },
    })

    expect(result).toMatchObject({
      ok: true,
      value: {
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'gamma24',
        outputRange: 'legal',
      },
    })
  })

  it('maps flat R2 look metadata to combined-look-output when output fields are present', () => {
    const result = mapProfileLUTContract({
      inputTransfer: 'arri-logc3',
      inputGamut: 'arri-wide-gamut-3',
      outputTransfer: 'srgb',
      outputGamut: 'rec709',
      intent: 'look',
    })

    expect(result).toEqual({
      ok: true,
      value: {
        role: 'combined-look-output',
        inputProfile: 'arri-awg3-logc3',
        inputGamut: 'arri-wide-gamut-3',
        inputTransfer: 'logc3',
        inputRange: 'full',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
  })

  it('maps legacy look intent to scene-creative without output metadata and fails closed', () => {
    const result = mapProfileLUTContract({
      intent: 'look',
      input: { gamut: 'arri-wide-gamut-3', transfer: 'logc3' },
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.code)).toContain(
        'unsupported-contract',
      )
    }
  })

  it.each(['monitoring', 'calibration', 'unknown', undefined] as const)(
    'rejects unsupported intent %s with a typed issue',
    (intent) => {
      const result = mapProfileLUTContract({
        intent,
        input: { gamut: 'rec709', transfer: 'srgb' },
        output: { gamut: 'rec709', transfer: 'gamma24' },
      })

      expect(result).toMatchObject({
        ok: false,
        issues: [{ code: 'unsupported-contract' }],
      })
    },
  )

  it('rejects unknown gamut or transfer values', () => {
    const result = mapProfileLUTContract({
      intent: 'combined-look-output',
      input: { gamut: 'not-a-gamut', transfer: 'logc3' },
      output: { gamut: 'rec709', transfer: 'not-a-transfer' },
    })

    expect(result).toMatchObject({
      ok: false,
      issues: [
        { code: 'unsupported-contract' },
        { code: 'unsupported-contract' },
      ],
    })
  })
})
