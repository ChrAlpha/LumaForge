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

type Direction = -1 | 1
type MathFunction = (typeof approximatedMath)[number]

async function runWithRounding<T>(
  functions: readonly MathFunction[],
  direction: (call: number, functionIndex: number) => Direction,
  run: () => T | Promise<T>,
): Promise<T> {
  const originals = functions.map((name) => [name, Math[name]] as const)
  try {
    for (const [functionIndex, [name, original]] of originals.entries()) {
      let call = 0
      Reflect.set(Math, name, (...args: number[]) =>
        adjacent(
          (original as (...xs: number[]) => number)(...args),
          direction(call++, functionIndex),
        ),
      )
    }
    return await run()
  } finally {
    for (const [name, original] of originals) Reflect.set(Math, name, original)
  }
}

export function withMathRounding<T>(
  direction: Direction,
  run: () => Promise<T>,
): Promise<T> {
  vi.resetModules()
  return runWithRounding(approximatedMath, () => direction, run)
}

// Stagger each function's own stream. The different periods vary the signs
// of adjacent operations, including repeated calls with the same argument.
export const INDEPENDENT_ROUNDING_PATTERNS = [
  [1, -1],
  [-1, -1, 1, -1, 1],
  [1, 1, -1, 1, -1, -1, -1, 1, 1, -1, 1],
] as const

export async function withIndependentMathRounding<T>(
  pattern: readonly Direction[],
  run: () => T,
): Promise<T> {
  const methods = ['cbrt', 'atan2', 'pow'] as const
  const seen = methods.map(() => new Set<Direction>())
  const result = await runWithRounding(
    methods,
    (call, i) => {
      const sign = pattern[(call + i) % pattern.length]
      seen[i].add(sign)
      return sign
    },
    run,
  )
  for (const [i, signs] of seen.entries()) {
    if (signs.size !== 2)
      throw new Error(`Math.${methods[i]} did not receive both ULP directions.`)
  }
  return result
}
