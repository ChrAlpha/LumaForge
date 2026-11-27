const binary64 = new DataView(new ArrayBuffer(8))
const implicitBit = 1n << 52n

/** Lay out a positive integer coefficient times 10^power using JSON's decimal cutoffs. */
function formatDecimal(coefficient: bigint, power: number): string {
  const raw = coefficient.toString()
  const point = raw.length + power
  const digits = raw.replace(/0+$/, '')
  if (point > 0 && point <= 21) {
    if (point >= digits.length) return digits.padEnd(point, '0')
    return `${digits.slice(0, point)}.${digits.slice(point)}`
  }
  if (point > -6 && point <= 0) return `0.${'0'.repeat(-point)}${digits}`
  const mantissa =
    digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`
  const exponent = point - 1
  return `${mantissa}e${exponent < 0 ? '' : '+'}${BigInt(exponent)}`
}

/** Shortest round-tripping decimal, closest to the exact value, ties to even. */
export function canonicalFiniteNumber(value: number): string {
  // Safe integers have a unique closest integer and use fixed notation, including -0.
  if (Number.isSafeInteger(value)) return BigInt(value).toString()

  const magnitude = Math.abs(value)
  binary64.setFloat64(0, magnitude)
  const bits = binary64.getBigUint64(0)
  const exponentBits = Number(bits >> 52n)
  const fraction = bits & (implicitBit - 1n)
  const significand = exponentBits === 0 ? fraction : implicitBit + fraction
  const binaryPower = Math.max(exponentBits, 1) - 1023 - 52

  // For negative powers, m / 2^p = (m * 5^p) / 10^p. This gives an exact
  // integer coefficient and a decimal point position even for subnormals.
  const exact =
    binaryPower < 0
      ? significand * 5n ** BigInt(-binaryPower)
      : significand << BigInt(binaryPower)
  const length = exact.toString().length
  const point = length + Math.min(binaryPower, 0)
  // At each precision only the adjacent grid points can be the closest
  // round-trip. Compare their distances in units of the exact coefficient.
  let unit = 10n ** BigInt(length - 1)
  for (let precision = 1; precision <= Math.min(length, 17); precision++) {
    const lower = exact / unit
    const upper = lower + 1n
    const twiceRemainder = 2n * (exact - lower * unit)
    const lowerFirst =
      twiceRemainder < unit || (twiceRemainder === unit && lower % 2n === 0n)
    // A power of two can have an asymmetric rounding interval. Its farther
    // neighbor on this decimal grid may round-trip even when the nearer one fails.
    for (const candidate of lowerFirst ? [lower, upper] : [upper, lower]) {
      const text = formatDecimal(candidate, point - precision)
      if (Number(text) === magnitude) return value < 0 ? `-${text}` : text
    }
    unit /= 10n
  }
  throw new Error(
    'A finite binary64 must round-trip within 17 significant digits.',
  )
}
