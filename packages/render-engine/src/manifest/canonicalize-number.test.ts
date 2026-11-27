import { describe, expect, it } from 'vitest'

import { canonicalizeJson } from './canonicalize'

const binary64 = new DataView(new ArrayBuffer(8))

function fromBits(bits: bigint): number {
  binary64.setBigUint64(0, bits)
  return binary64.getFloat64(0)
}

function bitsOf(value: number): bigint {
  binary64.setFloat64(0, value)
  return binary64.getBigUint64(0)
}

// These binary64 values sit exactly between two equally short decimals.
const ties: ReadonlyArray<readonly [string, string]> = [
  ['0xc2b1fb450d0ee950', '-19770892947177.312'],
  ['0xc3195e9bdd66df6d', '-1785224486303707.2'],
  ['0xc2d7eff4726c11c8', '-105277463048263.12'],
  ['0xc31041e8ae72c40d', '-1144016810586371.2'],
  ['0xc31a7d5faecaf771', '-1864049825594844.2'],
  ['0xc3164e30deadba89', '-1569605322239650.2'],
  ['0x43126071c1d41805', '1293147820066305.2'],
  ['0xc2d342cb952c48e8', '-84710417281315.62'],
  ['0x43158f48a1e7e2a9', '1517129156917418.2'],
  ['0x43052b6172e3d0ea', '744834006284829.2'],
  ['0x431e838ccdc10149', '2147222517989458.2'],
  ['0x42e881aac69d4904', '215561559927368.12'],
  ['0x4313b1e7a8077831', '1385908268031500.2'],
  ['0xc2b987508ff47b10', '-28068962890875.062'],
  ['0xc2df13c9a5e6f7e8', '-136679391730655.62'],
  ['0xc31af70bc0247495', '-1897494808698149.2'],
  ['0xc3109ab2603a3c15', '-1168422634163973.2'],
  ['0xc3190a775f94d975', '-1762095559685725.2'],
  ['0x431ae6236a5b4aa5', '1892847294272169.2'],
  ['0xc31fb6cc0fbebef1', '-2231677957943228.2'],
  ['0xc31bc7872e6784cd', '-1954801946059059.2'],
  ['0xc31ad96d50ea4545', '-1889353231667537.2'],
  ['0xc31f6993000eda89', '-2210451090028194.2'],
  ['0xc2d7eba8fdecab08', '-105203679867564.12'],
  ['0xc309f6456ed182d2', '-913456561270874.2'],
  ['0xc314b6e7cfe4106d', '-1457651568935963.2'],
  ['0x431d9dd714377e11', '2084080351829892.2'],
  ['0xc2ed1111d75c2224', '-255673207808273.12'],
  ['0x42b810acaf998290', '26459895732610.562'],
]

// xorshift64 samples sign, exponent and fraction bits with a reproducible seed.
function* randomBitPatterns() {
  let bits = 0x0123456789012345n
  for (let i = 0; i < 120_000; i++) {
    bits = BigInt.asUintN(64, bits ^ (bits << 13n))
    bits ^= bits >> 7n
    bits = BigInt.asUintN(64, bits ^ (bits << 17n))
    yield bits
  }
}

describe('canonical binary64 decimals', () => {
  it('chooses the even final digit when two shortest decimals are equally close', () => {
    // 1e15 + 1/4 is exact. The nearest 17-digit decimals end in .2 and .3.
    const quarter = 1e15 + 0.25
    expect(canonicalizeJson(quarter)).toBe('1000000000000000.2')
    expect(canonicalizeJson(-quarter)).toBe('-1000000000000000.2')
    expect(canonicalizeJson(1e15 + 0.75)).toBe('1000000000000000.8')
    for (const [bits, expected] of ties) {
      expect(canonicalizeJson(fromBits(BigInt(bits)))).toBe(expected)
    }
  })

  it('takes the closest round-tripping decimal at the shortest precision', () => {
    const closest = '1.0000000000000002'
    const alternate = '1.0000000000000003'
    expect(Number(alternate)).toBe(Number(closest))
    expect(canonicalizeJson(Number(alternate))).toBe(closest)

    // At this power of two, the closer 16-digit decimal falls outside its
    // rounding interval. The other 16-digit decimal rounds back to the input.
    const powerOfTwo = fromBits(0x0060000000000000n)
    expect(Number('7.120236347223044e-307')).not.toBe(powerOfTwo)
    expect(canonicalizeJson(powerOfTwo)).toBe('7.120236347223045e-307')
  })

  it('matches V8 at the notation, integer and binary64 range boundaries', () => {
    expect(canonicalizeJson(-0)).toBe('0')
    expect(canonicalizeJson(0)).toBe('0')
    const boundaries = [
      Number.MIN_VALUE,
      fromBits(1n << 52n),
      1e-7,
      1e-6,
      2 ** 53,
      1e20,
      1e21,
      Number.MAX_VALUE,
    ]
    for (const boundary of boundaries) {
      for (const delta of [-1n, 0n, 1n]) {
        const value = fromBits(bitsOf(boundary) + delta)
        for (const signed of [value, -value]) {
          if (Number.isFinite(signed)) {
            expect(canonicalizeJson(signed)).toBe(JSON.stringify(signed))
          } else {
            expect(() => canonicalizeJson(signed)).toThrow(/non-finite/)
          }
        }
      }
    }
  })

  it('matches V8 for 120,000 seeded binary64 bit patterns', () => {
    let finite = 0
    for (const bits of randomBitPatterns()) {
      const value = fromBits(bits)
      if (!Number.isFinite(value)) {
        expect(() => canonicalizeJson(value)).toThrow(/non-finite/)
        continue
      }
      const expected = JSON.stringify(value)
      const actual = canonicalizeJson(value)
      if (actual !== expected) {
        expect(actual, `binary64 bits 0x${bits.toString(16)}`).toBe(expected)
      }
      finite++
    }
    expect(finite).toBeGreaterThanOrEqual(100_000)
  }, 60_000)
})
