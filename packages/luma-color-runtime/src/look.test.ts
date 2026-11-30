import { describe, expect, it } from 'vitest'

import { generateIdentityLUT } from './cube-parser'
import { createTableLook, resolveLookRenditions } from './look'
import type { LUTContractSelection } from './types'

const table = generateIdentityLUT(17)
const display: LUTContractSelection = {
  inputProfile: 'display-srgb',
  role: 'display-look',
}

describe('createTableLook', () => {
  it.each([34, 47, 64, 65])(
    'constructs a look with a %i-point grid',
    (size) => {
      const result = createTableLook(generateIdentityLUT(size), display)
      expect(result.ok && result.look.operator.size).toBe(size)
    },
  )

  it.each([
    'inputProfile',
    'inputGamut',
    'inputTransfer',
    'inputRange',
    'outputGamut',
    'outputTransfer',
    'outputRange',
  ] as const)(
    'refuses every invalid supplied %s without substituting the profile or implied output',
    (field) => {
      for (const value of ['', 'not-registered', null, undefined, false]) {
        const result = createTableLook(table, {
          ...display,
          inputGamut: 'srgb-rec709',
          inputTransfer: 'srgb',
          inputRange: 'full',
          [field]: value,
        })
        expect(result, `${field}=${value}`).toMatchObject({
          ok: false,
          issues: expect.arrayContaining([expect.objectContaining({ field })]),
        })
      }
    },
  )

  it('resolves display defaults and records a declared unknown input separately', () => {
    const result = createTableLook(table, { ...display, inputRange: 'unknown' })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a display look')
    const signal = { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' }
    expect(result.look.contract).toEqual({
      role: 'display-look',
      input: signal,
      output: signal,
    })
    expect(result.assumptions).toEqual(['input-range-assumed-full'])
    expect(result.look.operator.data).toBe(table.data)
    expect(resolveLookRenditions(result.look)).toEqual({
      sdr: 'look-output',
      hdr: 'none',
    })
  })

  it.each([
    [
      { data: Array.from(table.data) as unknown as Float32Array },
      'Float32Array',
    ],
    [{ domainMax: null as unknown as [number, number, number] }, 'domain'],
    [{ size: 66 }, 'size'],
    [{ size: 34.5 }, 'size'],
    [{ data: new Float32Array(3) }, 'length'],
    [
      {
        data: Float32Array.from(table.data, (v, i) => (i === 5 ? Infinity : v)),
      },
      'value',
    ],
    [{ domainMin: [0, 1, 0] as [number, number, number] }, 'domain'],
    [{ domainMax: [Number.NaN, 1, 1] as [number, number, number] }, 'domain'],
  ] as const)('refuses an invalid table', (invalid, detail) => {
    const result = createTableLook({ ...table, ...invalid }, display)
    expect(result).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: 'invalid-table',
          message: expect.stringMatching(new RegExp(detail, 'i')),
        }),
      ]),
    })
  })

  it.each([
    ['technical-output', 's-log3', 'look-output', 'none'],
    ['scene-creative', 's-log3', 'linear-clip-srgb', 'scene-light'],
    ['combined-look-output', 'pq', 'bt2390-eetf-maxrgb', 'display-light'],
    ['technical-output', 'hlg', 'bt2390-eetf-maxrgb', 'display-light'],
  ] as const)(
    'derives the %s / %s renditions from the effective output',
    (role, outputTransfer, sdr, hdr) => {
      const result = createTableLook(table, {
        ...display,
        role,
        outputGamut: 'rec2020',
        outputTransfer,
        outputRange: 'legal',
      })
      if (!result.ok) throw new Error(result.issues[0].message)
      expect(resolveLookRenditions(result.look)).toEqual({ sdr, hdr })
      expect(result.assumptions).toEqual([])
    },
  )

  it('keeps the scene rendition without a look', () => {
    expect(resolveLookRenditions(null)).toEqual({
      sdr: 'linear-clip-srgb',
      hdr: 'scene-light',
    })
  })

  it.each([
    [
      { role: 'technical-output', inputProfile: 'display-srgb' },
      'unsupported-contract',
    ],
    [
      {
        ...display,
        outputGamut: 'rec2020',
        outputTransfer: 'hlg',
        outputRange: 'unknown',
      },
      'output-range-unknown',
    ],
    [
      {
        ...display,
        role: 'technical-output',
        outputGamut: 'rec2020',
        outputTransfer: 'linear',
        outputRange: 'legal',
      },
      'output-transfer-linear',
    ],
  ] as const)(
    'reports the contract issue before a bad table',
    (selection, code) => {
      const result = createTableLook({ ...table, size: 2 }, selection)
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('Expected the contract to be refused')
      expect(new Set(result.issues.map((issue) => issue.code))).toEqual(
        new Set([code]),
      )
    },
  )
})
