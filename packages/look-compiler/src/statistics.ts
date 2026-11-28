import { ciede2000, srgbToCielab } from '@lumaforge/luma-color-runtime'

import type { FidelityStat, FidelityStats } from './fidelity-layer'
import type { TestSetClass } from './test-set'
import { classDifferences, TEST_SET_CLASSES, testSetIdentity } from './test-set'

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

export function measureBand(
  reference: Float64Array,
  actual: Float64Array,
): FidelityStats {
  const n = testSetIdentity.sample_count
  if (actual.length !== n * 3)
    throw new RangeError(
      'Each RGB band must contain one triplet per test-set sample.',
    )
  const lab = (band: Float64Array, i: number) =>
    srgbToCielab([band[i], band[i + 1], band[i + 2]])
  const differences = Array.from({ length: n }, (_, i) =>
    ciede2000(lab(reference, 3 * i), lab(actual, 3 * i)),
  )
  const classes = Object.fromEntries(
    TEST_SET_CLASSES.map((group) => [
      group,
      summarize(classDifferences(group, differences)),
    ]),
  ) as Record<TestSetClass, FidelityStat>
  return { overall: summarize(differences), classes }
}
