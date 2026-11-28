import { ciede2000, srgb8ToCielab } from '@lumaforge/luma-color-runtime'

import type { FidelityStat, FidelityStats } from './report-schema'
import type { LookTestSet, TestSetClass } from './test-set'
import { TEST_SET_CLASSES } from './test-set'

/** Nearest rank is the ceil(p * n)-th value in ascending order, counting from one. */
function summarize(values: readonly number[]): FidelityStat {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const rank = (percent: number) => sorted[Math.ceil((percent * n) / 100) - 1]
  return {
    p50: rank(50),
    p95: rank(95),
    p99: rank(99),
    max: sorted[n - 1],
    mean: values.reduce((sum, value) => sum + value, 0) / n,
    n,
  }
}

export function measureFidelity(
  testSet: LookTestSet,
  reference: Uint8Array,
  actual: Uint8Array,
): FidelityStats {
  const n = testSet.identity.sample_count
  if (reference.length !== n * 3 || actual.length !== n * 3)
    throw new RangeError(
      'Each RGB band must contain one triplet per test-set sample.',
    )
  const lab = (band: Uint8Array, i: number) =>
    srgb8ToCielab([band[i], band[i + 1], band[i + 2]])
  const differences = Array.from({ length: n }, (_, i) =>
    ciede2000(lab(reference, 3 * i), lab(actual, 3 * i)),
  )
  const classes = Object.fromEntries(
    TEST_SET_CLASSES.map((group) => [
      group,
      summarize(testSet.classes[group].map((i) => differences[i])),
    ]),
  ) as Record<TestSetClass, FidelityStat>
  return { overall: summarize(differences), classes }
}
