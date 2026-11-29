import { describe, expect, it } from 'vitest'

import { adobeTableFingerprint } from './adobe-md5'
import type { AdobeRgbTable } from './adobe-rgbtable'
import { decodeAdobeRgbTable, encodeAdobeRgbTable } from './adobe-rgbtable'

function table(dimensions: 1 | 3, divisions: number): AdobeRgbTable {
  return {
    dimensions,
    divisions,
    primaries: 'srgb-rec709',
    gamma: 'srgb',
    gamut: 'clip',
    minAmount: 0,
    maxAmount: 2,
    flags: 0,
    samples: Uint16Array.from(
      { length: 3 * divisions ** dimensions },
      (_, i) => (i * 8191 + 37) % 65536,
    ),
  }
}

describe('adobe stream fingerprint (RFC 1321, appendix A.5)', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      'd174ab98d277d9f5a5611c2c9f419d9f',
    ],
    ['1234567890'.repeat(8), '57edf4a22be3c955ac49da2e2107b67a'],
  ])('%j', (input, expected) => {
    expect(adobeTableFingerprint(new TextEncoder().encode(input))).toBe(
      expected,
    )
  })
})

describe('adobe RGBTable binary stream', () => {
  for (const dimensions of [1, 3] as const) {
    it.each(dimensions === 1 ? [2, 17, 32, 64, 65] : [2, 17, 32, 64])(
      `round-trips a ${dimensions}D grid of %i divisions`,
      (divisions) => {
        const original = table(dimensions, divisions)
        const bytes = encodeAdobeRgbTable(original)
        const { samples, ...metadata } = decodeAdobeRgbTable(bytes)
        expect(metadata).toEqual({ ...original, samples: undefined })
        expect(samples.length).toBe(original.samples.length)
        expect(samples.every((value, i) => value === original.samples[i])).toBe(
          true,
        )
        expect(
          encodeAdobeRgbTable({ ...metadata, samples }).every(
            (value, i) => value === bytes[i],
          ),
        ).toBe(true)
      },
    )
  }
  it('transposes asymmetric 3D sample deltas between blue-fastest wire and red-fastest grid', () => {
    const input = table(3, 3)
    const bytes = encodeAdobeRgbTable(input)
    const view = new DataView(bytes.buffer)
    // Wire node (R=0,G=1,B=2), identity offsets [0,32768,65535].
    const node = (1 * 3 + 2) * 6 + 16
    const rgb = (2 * 3 * 3 + 1 * 3) * 3
    expect([0, 1, 2].map((c) => view.getUint16(node + 2 * c, true))).toEqual(
      [0, 32768, 65535].map(
        (ramp, c) => (input.samples[rgb + c] - ramp) & 65535,
      ),
    )
  })
  it('preserves each combination of space codes, amounts and EmbedNever in the wire stream', () => {
    const input = table(1, 3)
    for (const [p, primaries] of (
      [
        'srgb-rec709',
        'adobe-rgb',
        'prophoto-rgb',
        'display-p3',
        'rec2020',
      ] as const
    ).entries())
      for (const [g, gamma] of (
        ['linear', 'srgb', 'gamma18', 'gamma22', 'rec2020'] as const
      ).entries())
        for (const [m, gamut] of (['clip', 'extend'] as const).entries()) {
          const original = {
            ...input,
            primaries,
            gamma,
            gamut,
            minAmount: 0.25,
            maxAmount: 1,
            flags: 1 as const,
          }
          const bytes = encodeAdobeRgbTable(original)
          const view = new DataView(bytes.buffer)
          expect(bytes.length).toBe(66)
          expect(
            [34, 38, 42, 62].map((offset) => view.getUint32(offset, true)),
          ).toEqual([p, g, m, 1])
          expect(decodeAdobeRgbTable(bytes)).toEqual(original)
        }
  })
  it('matches the independent 3-division reference fingerprints including the optional word', () => {
    const original = {
      ...table(1, 3),
      samples: new Uint16Array([
        0, 0, 0, 32775, 32768, 32768, 65535, 65535, 65535,
      ]),
    }
    expect(adobeTableFingerprint(encodeAdobeRgbTable(original))).toBe(
      '57f55b5b0af71ba556ad41873f129163',
    )
    expect(
      adobeTableFingerprint(encodeAdobeRgbTable({ ...original, flags: 1 })),
    ).toBe('17ba1c529b84525ff59c7b7c089699ce')
  })
  it.each([
    [0, 2, 'unsupported-type'],
    [4, 2, 'unsupported-version'],
    [8, 2, 'unsupported-dimensions'],
    [12, 1, 'unsupported-divisions'],
    [12, 66, 'unsupported-divisions'],
    [34, 5, 'unsupported-primaries'],
    [38, 5, 'unsupported-gamma'],
    [42, 2, 'unsupported-gamut'],
    [62, 0, 'noncanonical-zero-flags'],
    [62, 2, 'unknown-flags'],
    [62, 3, 'unknown-flags'],
  ] as const)('rejects field at %i with value %i', (offset, value, code) => {
    const bytes = encodeAdobeRgbTable({ ...table(1, 3), flags: 1 })
    new DataView(bytes.buffer).setUint32(offset, value, true)
    expect(() => decodeAdobeRgbTable(bytes)).toThrow(code)
  })
  it.each([
    [1, 0, 'truncated-stream'],
    [1, 15, 'truncated-stream'],
    [1, 61, 'truncated-stream'],
    [1, 63, 'trailing-bytes'],
    [1, 65, 'trailing-bytes'],
    [1, 67, 'trailing-bytes'],
  ] as const)('rejects a %iD table of %i bytes', (dimensions, length, code) => {
    const data = new Uint8Array(length)
    data.set(encodeAdobeRgbTable(table(dimensions, 3)).subarray(0, length))
    expect(() => decodeAdobeRgbTable(data)).toThrow(code)
  })
  it.each([
    [Number.NaN, 1],
    [0, Infinity],
    [-0.01, 2],
    [1.5, 2],
    [0, 0.9],
    [1, 0],
  ])('refuses amount bounds [%s,%s]', (minAmount, maxAmount) => {
    const original = table(1, 3)
    const bytes = encodeAdobeRgbTable(original)
    const view = new DataView(bytes.buffer)
    view.setFloat64(46, minAmount, true)
    view.setFloat64(54, maxAmount, true)
    expect(() => decodeAdobeRgbTable(bytes)).toThrow('invalid-amount-bounds')
    expect(() =>
      encodeAdobeRgbTable({ ...original, minAmount, maxAmount }),
    ).toThrow('invalid-amount-bounds')
  })
  it('enforces dimensions and sample types at the write boundary', () => {
    const original = table(3, 2)
    for (const n of [1, 2.5, 65])
      expect(() => encodeAdobeRgbTable({ ...original, divisions: n })).toThrow(
        'unsupported-divisions',
      )
    const bytes = encodeAdobeRgbTable(original)
    new DataView(bytes.buffer).setUint32(12, 65, true)
    expect(() => decodeAdobeRgbTable(bytes)).toThrow('unsupported-divisions')
    expect(() =>
      encodeAdobeRgbTable({ ...original, samples: new Uint16Array(0) }),
    ).toThrow('invalid-samples')
    expect(() => encodeAdobeRgbTable({ ...original, flags: 2 as 1 })).toThrow(
      'unknown-flags',
    )
    expect(() =>
      encodeAdobeRgbTable({
        ...original,
        primaries: 'invalid' as 'display-p3',
      }),
    ).toThrow('unsupported-primaries')
  })
})
