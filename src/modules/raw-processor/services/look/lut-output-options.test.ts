import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import { composeLUTContractProfile } from './lut-contract'
import {
  buildLUTPickerOptions,
  isExportableOutputOption,
  toOutputCarrierProfile,
  toProfileOutputOption,
  toSearchOutputOption,
} from './lut-output-options'

const sony = getLUTColorProfile('sony-sgamut3cine-slog3')!
const panasonic = getLUTColorProfile('panasonic-vgamut-vlog')!
const nikon = getLUTColorProfile('nikon-bt2020-nlog')!
const displaySrgb = getLUTColorProfile('display-srgb')!
const rec709 = getLUTColorProfile('rec709-gamma24')!

describe('lutOutputOptions', () => {
  it('dedupes declared output options by output contract', () => {
    const sonyCombined = {
      ...sony,
      role: 'combined-look-output' as const,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'srgb' as const,
      outputRange: 'full' as const,
    }
    const panasonicCombined = {
      ...panasonic,
      role: 'combined-look-output' as const,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'srgb' as const,
      outputRange: 'full' as const,
    }

    const suggested = toProfileOutputOption(sonyCombined)!
    const sameSignal = toProfileOutputOption(panasonicCombined)!
    const { suggested: rows, groups } = buildLUTPickerOptions(
      [suggested],
      [sameSignal],
      { applied: sameSignal },
    )

    expect(rows).toHaveLength(1)
    expect(rows[0].selected).toBe(true)
    expect(rows[0].value).toBe(suggested)
    expect(rows[0].value.label).toBe('sRGB / Rec.709 primaries / sRGB')
    expect(groups).toHaveLength(0)
  })

  it('keeps output options that differ in gamut, transfer or range', () => {
    const base = toSearchOutputOption(sony)
    const gamut = { ...base, gamut: 'rec2020' as const }
    const transfer = { ...base, transfer: 'srgb' as const }
    const range = { ...base, range: 'legal' as const }
    const { suggested } = buildLUTPickerOptions(
      [base, gamut, transfer, range, { ...base, label: 'Alias' }],
      [],
      { applied: range },
    )

    expect(suggested.map((row) => row.value)).toEqual([
      base,
      gamut,
      transfer,
      range,
    ])
    expect(new Set(suggested.map((row) => row.key)).size).toBe(4)
    expect(
      suggested.filter((row) => row.selected).map((row) => row.value),
    ).toEqual([range])
  })

  it('declares no output option for a profile without a full output side', () => {
    expect(toProfileOutputOption(sony)).toBeUndefined()
    expect(
      toProfileOutputOption({
        ...sony,
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
      }),
    ).toBeUndefined()
  })

  it('offers a searched profile by its input side', () => {
    expect(toSearchOutputOption(nikon)).toEqual({
      label: nikon.label,
      gamut: nikon.inputGamut,
      transfer: nikon.inputTransfer,
      range: nikon.inputRange,
      sourceProfile: nikon,
    })
  })

  it('offers only outputs full-resolution export renders', () => {
    expect(isExportableOutputOption(toSearchOutputOption(rec709))).toBe(true)
    expect(isExportableOutputOption(toSearchOutputOption(sony))).toBe(true)
    for (const id of ['rec2100-pq', 'rec2100-hlg']) {
      const hdr = getLUTColorProfile(id)!
      expect(isExportableOutputOption(toSearchOutputOption(hdr)), id).toBe(true)
    }
    expect(
      isExportableOutputOption(
        toSearchOutputOption({ ...sony, inputTransfer: 'linear' }),
      ),
    ).toBe(false)
  })

  it('composes the full contract through the carrier profile', () => {
    const combined = {
      ...panasonic,
      role: 'combined-look-output' as const,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'gamma24' as const,
      outputRange: 'legal' as const,
    }
    const declared = toProfileOutputOption(combined)!
    const carrier = toOutputCarrierProfile(declared)

    expect(carrier).toMatchObject({
      id: panasonic.id,
      inputGamut: 'srgb-rec709',
      inputTransfer: 'gamma24',
      inputRange: 'legal',
    })
    expect(carrier.outputGamut).toBeUndefined()
    expect(carrier.outputTransfer).toBeUndefined()
    expect(carrier.outputRange).toBeUndefined()

    expect(composeLUTContractProfile(sony, carrier)).toEqual(
      composeLUTContractProfile(sony, {
        ...rec709,
        inputRange: 'legal',
      }),
    )
    expect(
      composeLUTContractProfile(
        sony,
        toOutputCarrierProfile(toSearchOutputOption(displaySrgb)),
      ),
    ).toEqual(composeLUTContractProfile(sony, displaySrgb))
  })

  it('dedupes the same input contract across suggestions and registry choices', () => {
    const annotated = { ...sony, role: 'combined-look-output' as const }
    const gamut = { ...sony, inputGamut: 'rec2020' as const }
    const transfer = { ...sony, inputTransfer: 'srgb' as const }
    const range = { ...sony, inputRange: 'legal' as const }
    const alias = { ...sony, id: 'alias', label: 'Alias' }
    const { suggested, groups } = buildLUTPickerOptions(
      [annotated, { ...annotated, outputRange: 'full' }],
      [sony, alias, gamut, transfer, range],
      { applied: alias },
    )
    expect(suggested).toHaveLength(1)
    expect(suggested[0]).toMatchObject({ selected: false, value: annotated })
    const rows = groups.flatMap((group) => group.items)
    expect(rows.map((row) => row.value)).toEqual([sony, gamut, transfer, range])
    expect(new Set([...suggested, ...rows].map((row) => row.key)).size).toBe(5)
    expect(rows.filter((row) => row.selected).map((row) => row.value)).toEqual([
      sony,
    ])
  })

  it('groups output options by vendor in first-seen order', () => {
    const { groups } = buildLUTPickerOptions(
      [],
      [nikon, displaySrgb, sony, rec709, panasonic].map(toSearchOutputOption),
    )

    expect(
      groups.map((group) => [
        group.label,
        group.items.map((row) => row.value.sourceProfile.id),
      ]),
    ).toEqual([
      ['Nikon', [nikon.id]],
      ['Output', [displaySrgb.id, rec709.id]],
      ['Sony', [sony.id]],
      ['Panasonic', [panasonic.id]],
    ])
  })
})
