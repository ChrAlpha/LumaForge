import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { displayOutputCases } from './display-output.fixture'
import { deriveLUTContractView } from './lut-contract'
import {
  formatLUTContractOutput,
  getProfileContractLabel,
  getProfileGroupLabel,
  getProfileOutputLabel,
  groupByProfile,
} from './lut-contract-labels'

const vlog709 = getLUTColorProfile('panasonic-vgamut-vlog')! // input-only unless output annotated
const displaySrgb = getLUTColorProfile('display-srgb')!

describe('getProfileOutputLabel', () => {
  it.each(displayOutputCases)(
    'names the $kind $gamut/$transfer output',
    ({ kind, gamut, transfer, label, contract }) => {
      const view = deriveLUTContractView({
        sourceKey: 'a'.repeat(64),
        contract,
        declared: { kind: 'unknown' },
        suggestions: [],
        fixed: false,
      })
      expect(view.status).toBe('confirmed')
      if (view.status !== 'confirmed') throw new Error('Missing output')
      expect(view.output).toEqual({ kind, gamut, transfer, range: 'full' })
      expect(formatLUTContractOutput(view.output)).toBe(label)
      expect(getProfileOutputLabel(view.profile)).toBe(label)
    },
  )

  it('names a declared scene output by gamut and transfer', () => {
    expect(
      getProfileOutputLabel({
        ...displaySrgb,
        role: 'technical-output',
        outputGamut: 'v-gamut',
        outputTransfer: 'v-log',
        outputRange: 'full',
      }),
    ).toBe('V-Gamut / V-Log')
  })

  it('asks for an output when the contract has none', () => {
    expect(getProfileOutputLabel(vlog709)).toBe('Output profile required')
  })
})

describe('getProfileContractLabel', () => {
  it('returns the profile label without the output suffix when the profile has a full output contract', () => {
    const complete = {
      ...vlog709,
      role: 'combined-look-output' as const,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'gamma24' as const,
      outputRange: 'full' as const,
    }
    expect(getProfileContractLabel(complete)).toBe(vlog709.label)
    expect(getProfileContractLabel(complete)).not.toContain('->')
  })

  it('returns the profile label when the profile lacks an output contract', () => {
    expect(getProfileContractLabel(vlog709)).toBe(vlog709.label)
  })
})

describe('groupByProfile', () => {
  const sony = getLUTColorProfile('sony-sgamut3cine-slog3')!
  const nikon = getLUTColorProfile('nikon-bt2020-nlog')!
  const rec709 = getLUTColorProfile('rec709-gamma24')!

  it('groups profiles by vendor in first-seen order', () => {
    const groups = groupByProfile(
      [nikon, displaySrgb, sony, rec709, vlog709],
      (profile) => profile,
    )

    expect(
      groups.map((group) => [group.label, group.items.map((item) => item.id)]),
    ).toEqual([
      ['Nikon', [nikon.id]],
      ['Output', [displaySrgb.id, rec709.id]],
      ['Sony', [sony.id]],
      ['Panasonic', [vlog709.id]],
    ])
  })

  it('names a display look Output and an unknown vendor Other', () => {
    expect(getProfileGroupLabel({ ...sony, role: 'display-look' })).toBe(
      'Output',
    )
    expect(getProfileGroupLabel({ ...sony, label: 'Custom log' })).toBe('Other')
  })

  it('groups the Rec.2100 HDR carriers under HDR', () => {
    expect(getProfileGroupLabel({ ...sony, label: 'Rec.2100 PQ' })).toBe('HDR')
    expect(getProfileGroupLabel({ ...sony, label: 'Rec.2100 HLG' })).toBe('HDR')
  })
})
