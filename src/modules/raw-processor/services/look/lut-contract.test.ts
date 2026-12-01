import type {
  LUTColorProfile,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  buildStoredContractSelection,
  getLUTColorProfile,
  toLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import type { LookContractState } from './active-look'
import {
  deriveLUTContractView,
  describeLUTContractOutput,
  getResolvedProfile,
  hasDeclaredExecutableOutput,
} from './lut-contract'

function requireProfile(id: string): LUTColorProfile {
  const profile = getLUTColorProfile(id)
  if (!profile) throw new Error(`Missing test profile ${id}`)
  return profile
}

const vlog = requireProfile('panasonic-vgamut-vlog') // input-only
const slog3 = requireProfile('sony-sgamut3cine-slog3') // input-only
const displaySrgb = requireProfile('display-srgb') // display look, no output

const vlogTo709: LUTColorProfile = {
  ...vlog,
  role: 'combined-look-output',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'gamma24',
  outputRange: 'full',
}

describe('describeLUTContractOutput', () => {
  it('implies display output for a display look on display input', () => {
    expect(describeLUTContractOutput(displaySrgb)).toEqual({
      kind: 'display-implied',
      gamut: 'srgb-rec709',
      transfer: 'srgb',
      range: 'full',
    })
  })

  it('reports a missing output for an input-only scene profile', () => {
    expect(describeLUTContractOutput(vlog)).toEqual({ kind: 'missing' })
    expect(
      describeLUTContractOutput({ ...vlog, outputGamut: 'srgb-rec709' }),
    ).toEqual({ kind: 'missing' })
  })

  it('reports a missing output for a display look on scene input', () => {
    expect(
      describeLUTContractOutput({ ...slog3, role: 'display-look' }),
    ).toEqual({ kind: 'missing' })
  })

  it('describes a declared display output', () => {
    expect(describeLUTContractOutput(vlogTo709)).toEqual({
      kind: 'declared',
      gamut: 'srgb-rec709',
      transfer: 'gamma24',
      range: 'full',
    })
  })

  it('describes a declared scene output', () => {
    expect(
      describeLUTContractOutput({
        ...slog3,
        role: 'technical-output',
        outputGamut: 'v-gamut',
        outputTransfer: 'v-log',
        outputRange: 'legal',
      }),
    ).toEqual({
      kind: 'declared',
      gamut: 'v-gamut',
      transfer: 'v-log',
      range: 'legal',
    })
  })
})

describe('hasDeclaredExecutableOutput', () => {
  it('requires the suggestion to declare every output field', () => {
    expect(hasDeclaredExecutableOutput(vlog)).toBe(false)
    expect(hasDeclaredExecutableOutput(displaySrgb)).toBe(false)
    expect(
      hasDeclaredExecutableOutput({ ...displaySrgb, outputTransfer: 'srgb' }),
    ).toBe(false)
  })

  it('checks whether the declared output can execute', () => {
    expect(hasDeclaredExecutableOutput(vlogTo709)).toBe(true)
    expect(
      hasDeclaredExecutableOutput({ ...vlogTo709, outputRange: 'unknown' }),
    ).toBe(false)
  })
})

function stored(profile: LUTColorProfile): StoredLUTContractSelection {
  const built = buildStoredContractSelection(toLUTContractSelection(profile))
  if (!built.ok) throw new Error(built.issues[0].message)
  return built.value
}

function lookContract(
  overrides: Partial<LookContractState> = {},
): LookContractState {
  return {
    sourceKey: 'a'.repeat(64),
    contract: null,
    declared: { kind: 'unknown' },
    suggestions: [],
    fixed: false,
    ...overrides,
  }
}

describe('getResolvedProfile', () => {
  it('shows a contract as the profile it names, with its own output', () => {
    expect(getResolvedProfile(stored(vlogTo709))).toEqual(vlogTo709)
    expect(getResolvedProfile(stored(displaySrgb)).id).toBe('display-srgb')
  })

  it('names no registry profile for a contract that names none', () => {
    const { inputProfile: _inputProfile, ...unnamed } = stored(vlogTo709)
    expect(getResolvedProfile(unnamed)).toMatchObject({
      id: '',
      inputGamut: 'v-gamut',
      outputTransfer: 'gamma24',
    })
  })
})

describe('deriveLUTContractView', () => {
  it('returns confirmed with the implied display output for a display contract', () => {
    const view = deriveLUTContractView(
      lookContract({ contract: stored(displaySrgb) }),
    )
    expect(view).toEqual({
      status: 'confirmed',
      profile: displaySrgb,
      output: {
        kind: 'display-implied',
        gamut: 'srgb-rec709',
        transfer: 'srgb',
        range: 'full',
      },
    })
  })

  it('returns confirmed with the declared output for a complete contract', () => {
    const view = deriveLUTContractView(
      lookContract({ contract: stored(vlogTo709) }),
    )
    expect(view.status).toBe('confirmed')
    if (view.status === 'confirmed') {
      expect(view.output).toEqual({
        kind: 'declared',
        gamut: 'srgb-rec709',
        transfer: 'gamma24',
        range: 'full',
      })
    }
  })

  it('returns incomplete-output when the contract has no output side', () => {
    const {
      outputGamut: _gamut,
      outputTransfer: _transfer,
      outputRange: _range,
      ...inputOnly
    } = stored(vlogTo709)
    const view = deriveLUTContractView(lookContract({ contract: inputOnly }))
    expect(view).toEqual({
      status: 'incomplete-output',
      profile: { ...vlog, role: 'combined-look-output' },
    })
  })

  it('derives the status from the contract, not from profile wording', () => {
    const { outputGamut: _gamut, ...withoutOutput } = stored({
      ...vlogTo709,
      label: 'Output profile required',
    })
    expect(
      deriveLUTContractView(lookContract({ contract: withoutOutput })).status,
    ).toBe('incomplete-output')

    const relabelledComplete = {
      ...vlogTo709,
      label: 'Output profile required',
    }
    expect(
      deriveLUTContractView(
        lookContract({ contract: stored(relabelledComplete) }),
      ).status,
    ).toBe('confirmed')
  })

  it('shows the contract in force over what the source declares', () => {
    const view = deriveLUTContractView(
      lookContract({
        contract: stored(vlogTo709),
        declared: { kind: 'unknown', issues: ['LUMAFORGE_OUTPUT_RANGE'] },
      }),
    )
    expect(view.status).toBe('confirmed')
  })

  it('returns recommended with completesContract=false for an input-only recommendation', () => {
    const view = deriveLUTContractView(
      lookContract({
        declared: { kind: 'recommended', recommendations: [vlog] },
      }),
    )
    expect(view.status).toBe('recommended')
    if (view.status === 'recommended') {
      expect(view.recommendation.id).toBe(vlog.id)
      expect(view.completesContract).toBe(false)
    }
  })

  it('returns recommended with completesContract=true when the recommendation has a full output', () => {
    const view = deriveLUTContractView(
      lookContract({
        declared: { kind: 'recommended', recommendations: [vlogTo709, slog3] },
      }),
    )
    expect(view.status).toBe('recommended')
    if (view.status === 'recommended') {
      expect(view.completesContract).toBe(true)
      expect(view.recommendations.map((profile) => profile.id)).toEqual([
        vlogTo709.id,
        slog3.id,
      ])
    }
  })

  it('returns unsupported-output with recommendations', () => {
    const view = deriveLUTContractView(
      lookContract({
        declared: { kind: 'unsupported-output', recommendations: [vlog] },
      }),
    )
    expect(view.status).toBe('unsupported-output')
    if (view.status === 'unsupported-output') {
      expect(view.recommendations.map((profile) => profile.id)).toEqual([
        vlog.id,
      ])
    }
  })

  it('names the malformed field of a declaration', () => {
    expect(
      deriveLUTContractView(
        lookContract({
          declared: { kind: 'unknown', issues: ['LUMAFORGE_OUTPUT_RANGE'] },
        }),
      ),
    ).toEqual({ status: 'unknown', issues: ['LUMAFORGE_OUTPUT_RANGE'] })
  })

  it('returns unknown when there is nothing to work with', () => {
    expect(deriveLUTContractView(null).status).toBe('unknown')
    expect(deriveLUTContractView(lookContract()).status).toBe('unknown')
    expect(
      deriveLUTContractView(
        lookContract({
          declared: { kind: 'recommended', recommendations: [] },
        }),
      ).status,
    ).toBe('unknown')
  })
})
