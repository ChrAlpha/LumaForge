import { describe, expect, it } from 'vitest'

import {
  assignCardFilename,
  canonicalLumixCardFilename,
  cardEntriesNamed,
  cardFilename,
} from './card-names'

const digest = 'abcd'.repeat(16)

describe('canonicalLumixCardFilename', () => {
  it('folds only ASCII letters in a complete 8.3 LUMIX card filename', () => {
    expect(canonicalLumixCardFilename('a1B2c3D4.CuBe')).toBe('A1B2C3D4.CUBE')
    for (const name of [
      '.CUBE',
      '123456789.CUBE',
      'A_B.CUBE',
      'A.CUB',
      'A.CUBE\n',
      '\u017F.CUBE',
      '\u212A.CUBE',
      'ß.CUBE',
    ])
      expect(canonicalLumixCardFilename(name), name).toBeNull()
  })
})

describe('cardFilename', () => {
  it('counts only valid ASCII card names as occupied and skips reserved device names', () => {
    const occupied = new Map<string, string | null>([['ß.CUBE', null]])
    expect(cardFilename('SS', digest, occupied)).toBe('SS.CUBE')
    occupied.set('sS.cUbE', digest)
    expect(cardFilename('SS', digest, occupied)).toBe('SS.CUBE')
    occupied.set('sS.cUbE', null)
    expect(cardFilename('SS', digest, occupied)).toBe('SSABCD.CUBE')
    for (const stem of ['con', 'PRN', 'aux', 'NuL', 'com1', 'LpT9'])
      expect(cardFilename(stem, digest)).toBe(`${stem.toUpperCase()}ABCD.CUBE`)
  })
})

describe('cardEntriesNamed', () => {
  it('finds every spelling of a card name and nothing else', () => {
    expect(
      cardEntriesNamed(
        ['warm.cube', 'WARM.CUBE', 'WARM.CUBE.tmp', 'WARMER.CUBE', 'DCIM'],
        'WARM.CUBE',
      ),
    ).toEqual(['warm.cube', 'WARM.CUBE'])
    expect(cardEntriesNamed([], 'WARM.CUBE')).toEqual([])
  })
})

describe('assignCardFilename', () => {
  it('offers the stem, then each suffixed name, never one it was refused', async () => {
    const offered: string[] = []
    const taken = await assignCardFilename('Warm Fade', digest, (name) => {
      offered.push(name)
      return Promise.resolve(offered.length === 3 ? name : null)
    })
    expect(offered[0]).toBe('WARMFADE.CUBE')
    expect(offered[1]).toBe('WARMABCD.CUBE')
    expect(new Set(offered).size).toBe(3)
    expect(taken).toBe(offered[2])
  })

  it('answers with what the attempt took', async () => {
    await expect(
      assignCardFilename('Warm', digest, (name) =>
        Promise.resolve({ name, written: true }),
      ),
    ).resolves.toEqual({ name: 'WARM.CUBE', written: true })
  })
})
