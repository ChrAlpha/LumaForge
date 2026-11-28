import { vi } from 'vitest'

const approximatedMath = [
  'acos',
  'acosh',
  'asin',
  'asinh',
  'atan',
  'atanh',
  'atan2',
  'cbrt',
  'cos',
  'cosh',
  'exp',
  'expm1',
  'hypot',
  'log',
  'log1p',
  'log2',
  'log10',
  'pow',
  'sin',
  'sinh',
  'sqrt',
  'tan',
  'tanh',
] as const

const bits = new DataView(new ArrayBuffer(8))

function adjacent(value: number, direction: number): number {
  if (!Number.isFinite(value)) return value
  if (value === 0) return direction * Number.MIN_VALUE
  bits.setFloat64(0, value)
  bits.setBigUint64(
    0,
    bits.getBigUint64(0) + BigInt(value > 0 ? direction : -direction),
  )
  return bits.getFloat64(0)
}

/** Load and run the measurement with every implementation-approximated Math result moved one ULP. */
export async function withMathRounding<T>(
  direction: -1 | 1,
  run: () => Promise<T>,
): Promise<T> {
  vi.resetModules()
  const originals = approximatedMath.map((name) => [name, Math[name]] as const)
  try {
    for (const [name, original] of originals) {
      Reflect.set(Math, name, (...args: number[]) =>
        adjacent((original as (...xs: number[]) => number)(...args), direction),
      )
    }
    return await run()
  } finally {
    for (const [name, original] of originals) Reflect.set(Math, name, original)
  }
}
