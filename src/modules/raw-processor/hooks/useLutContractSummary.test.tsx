import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { lookContractState } from '../services/look/active-look'
import { testActiveLook } from '../test-support/builders'
import { useLutContractSummary } from './useLutContractSummary'

function requireProfile(id: string) {
  const profile = getLUTColorProfile(id)
  if (!profile) throw new Error(`Missing test profile ${id}`)
  return profile
}

describe('useLutContractSummary', () => {
  it('shows the contract in force and keeps the source suggestions on offer', () => {
    const recommendation = requireProfile('sony-sgamut3cine-slog3')
    const resolved = requireProfile('display-srgb')
    const { result } = renderHook(() =>
      useLutContractSummary(
        lookContractState(
          testActiveLook({
            declared: {
              kind: 'recommended',
              recommendations: [recommendation],
            },
          }),
        ),
      ),
    )

    expect(result.current.resolvedProfile?.id).toBe(resolved.id)
    expect(result.current.contractView).toEqual({
      status: 'confirmed',
      profile: resolved,
      output: {
        kind: 'display-implied',
        gamut: 'srgb-rec709',
        transfer: 'srgb',
        range: 'full',
      },
    })
    expect(result.current.profileSuggestions).toEqual([recommendation])
  })

  it('offers no suggestion for a source that declares its contract', () => {
    const { result } = renderHook(() =>
      useLutContractSummary(lookContractState(testActiveLook())),
    )
    expect(result.current.profileSuggestions).toEqual([])
  })

  it('asks for a contract while the look waits for one', () => {
    const recommendation = requireProfile('sony-sgamut3cine-slog3')
    const { result } = renderHook(() =>
      useLutContractSummary(
        lookContractState(
          testActiveLook({
            contract: null,
            declared: {
              kind: 'recommended',
              recommendations: [recommendation],
            },
          }),
        ),
      ),
    )

    expect(result.current.resolvedProfile).toBeUndefined()
    expect(result.current.contractView).toMatchObject({
      status: 'recommended',
      recommendation,
    })
    expect(result.current.profileSuggestions).toEqual([recommendation])
  })

  it('shows nothing without a look', () => {
    const { result } = renderHook(() => useLutContractSummary(null))
    expect(result.current.contractView).toEqual({ status: 'unknown' })
    expect(result.current.profileSuggestions).toEqual([])
  })
})
