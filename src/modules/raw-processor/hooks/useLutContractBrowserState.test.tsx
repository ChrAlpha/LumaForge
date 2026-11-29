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

    expect(result.current.searchResults.map((profile) => profile.id)).toContain(
      profile.id,
    )
    expect(
      result.current.visibleSuggestions.map((profile) => profile.id),
    ).toContain(profile.id)
    expect(result.current.activeOutputOptionId).toBe(
      `${currentProfile.id}:declared-output`,
    )
    expect(result.current.hasInputMatches).toBe(true)
    expect(result.current.hasOutputMatches).toBe(true)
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
    const inputs = result.current.groupedInputProfiles.flatMap((group) =>
      group.items.map((profile) => profile.id),
    )
    const outputs = [
      ...result.current.suggestedOutputOptions,
      ...result.current.groupedOutputOptions.flatMap((group) => group.items),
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
        outputs.filter((option) => option.sourceProfile.id === id),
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
      result.current.groupedOutputOptions.flatMap((group) =>
        group.items.map((option) => option.sourceProfile.id),
      )
    expect(outputIds()).toContain(linear.id)
    rerender('panasonic-vgamut-vlog')
    expect(outputIds()).not.toContain(linear.id)
  })

  it('lists Rec.2100 HDR carriers as inputs and outputs', () => {
    const { result } = renderHook(() =>
      useLutContractBrowserState({ query: 'Rec.2100', suggestions: [] }),
    )
    const inputIds = result.current.groupedInputProfiles.flatMap((group) =>
      group.items.map((profile) => profile.id),
    )
    const outputIds = result.current.groupedOutputOptions.flatMap((group) =>
      group.items.map((option) => option.sourceProfile.id),
    )

    expect(inputIds).toEqual(
      expect.arrayContaining(['rec2100-pq', 'rec2100-hlg']),
    )
    expect(outputIds).toEqual(
      expect.arrayContaining(['rec2100-pq', 'rec2100-hlg']),
    )
  })
})
