import { describe, expect, it } from 'vitest'

import type { FidelityStats, PipelineFidelity } from './fidelity-layer'
import { TEST_SET_CLASSES } from './test-set'
import { fidelityShortfalls } from './verdict'

/** Stats whose every class and overall statistic is `base`, but for the ones given. */
function stats(
  base: number,
  set: { overall?: number; gray?: number; skin?: number; max?: number } = {},
): FidelityStats {
  const stat = (p95: number, max = Math.max(p95, base)) => ({
    n: 9,
    p50: Math.min(base, p95),
    p95,
    p99: p95,
    max,
    mean: Math.min(base, p95),
  })
  return {
    overall: stat(set.overall ?? base, set.max),
    classes: Object.fromEntries(
      TEST_SET_CLASSES.map((name) => [
        name,
        stat(name === 'gray' || name === 'skin' ? (set[name] ?? base) : base),
      ]),
    ) as FidelityStats['classes'],
  }
}

function pipeline(layer: FidelityStats): PipelineFidelity {
  return {
    ...layer,
    model: { id: 'model', version: 1, validation: 'spec' },
  } as PipelineFidelity
}

describe('fidelityShortfalls', () => {
  it('names the gates of the next stricter verdict a report misses, and nothing for an exact one', () => {
    // Overall p95 1.79 passes Close (2), but skin tones at 5.4 miss
    // Approximate's 5: a refusal held back by skin tones alone.
    const refused = pipeline(stats(0.4, { overall: 1.79, skin: 5.4 }))
    expect(
      fidelityShortfalls({
        verdict: 'refused',
        pipeline: refused,
        encoding: null,
      }),
    ).toEqual([{ gate: 'skin.p95', value: 5.4, limit: 5 }])

    // Approximate: what Close asks for.
    expect(
      fidelityShortfalls({
        verdict: 'approximate',
        pipeline: pipeline(stats(0.4, { overall: 2.5, gray: 1.6 })),
        encoding: null,
      }),
    ).toEqual([
      { gate: 'overall.p95', value: 2.5, limit: 2 },
      { gate: 'gray.p95', value: 1.6, limit: 1.5 },
    ])

    expect(
      fidelityShortfalls({
        verdict: 'exact',
        pipeline: pipeline(stats(0.1)),
        encoding: null,
      }),
    ).toEqual([])
    expect(
      fidelityShortfalls({
        verdict: 'refused',
        pipeline: null,
        encoding: null,
      }),
    ).toEqual([])
  })

  it('reads the worse of the pipeline and the encoding', () => {
    expect(
      fidelityShortfalls({
        verdict: 'approximate',
        pipeline: pipeline(stats(0.4)),
        encoding: stats(0.4, { gray: 1.9 }),
      }),
    ).toEqual([{ gate: 'gray.p95', value: 1.9, limit: 1.5 }])
  })
})
