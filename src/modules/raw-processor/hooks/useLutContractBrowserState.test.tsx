import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useLutContractBrowserState } from './useLutContractBrowserState'

describe('useLutContractBrowserState', () => {
  it('derives shared contract profile and output browser state', () => {
    const profile = getLUTColorProfile('sony-sgamut3cine-slog3')
    if (!profile) throw new Error('Missing test profile')
    const currentProfile = {
      ...profile,
      role: 'combined-look-output' as const,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'srgb' as const,
      outputRange: 'full' as const,
    }

    const { result } = renderHook(() =>
      useLutContractBrowserState({
        query: 'sony',
        suggestions: [profile],
        currentProfile,
      }),
    )

    expect(result.current.inputs.suggested.map((row) => row.value)).toContain(
      profile,
    )
    const inputs = result.current.inputs.groups.flatMap((group) => group.items)
    const outputs = result.current.outputs.groups.flatMap(
      (group) => group.items,
    )
    expect(inputs.filter((row) => row.selected)).toMatchObject([
      { value: currentProfile },
    ])
    expect(outputs.filter((row) => row.selected)).toMatchObject([
      { value: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' } },
    ])
    expect(result.current.inputs.hasMatches).toBe(true)
    expect(result.current.outputs.hasMatches).toBe(true)
  })

  it('offers distinct suggested outputs even when their input contracts coincide', () => {
    const p3 = getLUTColorProfile('display-p3-srgb')!
    const first = {
      ...p3,
      outputGamut: 'srgb-rec709' as const,
      outputTransfer: 'srgb' as const,
      outputRange: 'full' as const,
    }
    const second = { ...first, outputRange: 'legal' as const }
    const { result } = renderHook(() =>
      useLutContractBrowserState({
        query: 'Display P3',
        suggestions: [first, second],
        draftInputProfile: p3,
        currentProfile: second,
      }),
    )
    expect(result.current.inputs.suggested).toMatchObject([
      { selected: true, value: first },
    ])
    expect(result.current.outputs.suggested).toMatchObject([
      { selected: false, value: { range: 'full' } },
      { selected: true, value: { range: 'legal' } },
    ])
  })
  it('keeps the applied choice in its own group when the search excludes its profile', () => {
    const registry = getLUTColorProfile('display-p3-srgb')!
    const suggested: typeof registry = {
      ...registry,
      role: 'combined-look-output',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'gamma24',
      outputRange: 'full',
    }
    const { result, rerender } = renderHook(
      (currentProfile: typeof registry) =>
        useLutContractBrowserState({
          query: 'unrelated-search',
          suggestions: [suggested],
          currentProfile,
        }),
      { initialProps: suggested },
    )
    expect(result.current.inputs.suggested).toMatchObject([
      { selected: true, value: suggested },
    ])
    expect(result.current.outputs.suggested).toMatchObject([
      { selected: true, value: { transfer: 'gamma24' } },
    ])
    expect(result.current.inputs.groups).toHaveLength(0)
    expect(result.current.outputs.groups).toHaveLength(0)
    rerender(registry)
    expect(result.current.inputs.suggested).toHaveLength(0)
    expect(result.current.outputs.suggested).toHaveLength(0)
    expect(
      result.current.inputs.groups.flatMap((group) => group.items),
    ).toMatchObject([{ selected: true, value: registry }])
    expect(
      result.current.outputs.groups.flatMap((group) => group.items),
    ).toMatchObject([{ selected: true, value: { label: registry.label } }])
  })
  it('offers the five display spaces and shows a selected output only once', () => {
    const p3 = getLUTColorProfile('display-p3-srgb')!
    const { result } = renderHook(() =>
      useLutContractBrowserState({
        query: '',
        suggestions: [],
        draftInputProfile: p3,
        currentProfile: {
          ...p3,
          outputGamut: p3.inputGamut,
          outputTransfer: p3.inputTransfer,
          outputRange: 'full',
        },
      }),
    )
    const inputs = result.current.inputs.groups.flatMap((group) =>
      group.items.map((row) => row.value.id),
    )
    const outputs = [
      ...result.current.outputs.suggested,
      ...result.current.outputs.groups.flatMap((group) => group.items),
    ]
    for (const id of [
      'display-p3-srgb',
      'adobe-rgb-gamma22',
      'prophoto-gamma18',
      'rec2020-sdk-rec709',
      'srgb-linear',
    ]) {
      expect(inputs).toContain(id)
      expect(
        outputs.filter((row) => row.value.sourceProfile.id === id),
      ).toHaveLength(1)
    }
  })

  it('offers linear output for a display input and filters it out when the draft changes to log', () => {
    const linear = getLUTColorProfile('srgb-linear')!
    const { result, rerender } = renderHook(
      (inputId: string) =>
        useLutContractBrowserState({
          query: '',
          suggestions: [],
          draftInputProfile: getLUTColorProfile(inputId),
        }),
      { initialProps: 'display-p3-srgb' },
    )
    const outputIds = () =>
      result.current.outputs.groups.flatMap((group) =>
        group.items.map((row) => row.value.sourceProfile.id),
      )
    expect(outputIds()).toContain(linear.id)
    rerender('panasonic-vgamut-vlog')
    expect(outputIds()).not.toContain(linear.id)
  })

  it('lists Rec.2100 HDR carriers as inputs and outputs', () => {
    const { result } = renderHook(() =>
      useLutContractBrowserState({ query: 'Rec.2100', suggestions: [] }),
    )
    const inputIds = result.current.inputs.groups.flatMap((group) =>
      group.items.map((row) => row.value.id),
    )
    const outputIds = result.current.outputs.groups.flatMap((group) =>
      group.items.map((row) => row.value.sourceProfile.id),
    )

    expect(inputIds).toEqual(
      expect.arrayContaining(['rec2100-pq', 'rec2100-hlg']),
    )
    expect(outputIds).toEqual(
      expect.arrayContaining(['rec2100-pq', 'rec2100-hlg']),
    )
  })
})
