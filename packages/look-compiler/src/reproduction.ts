import { canonicalizeJson } from '@lumaforge/render-engine/manifest'

import type { LookFidelityReport } from './report-schema'
import { TEST_SET_CLASSES } from './test-set'
import { FIDELITY_GATES } from './verdict'

const tolerance = 0.02
function agrees(a: number, b: number): boolean {
  return Math.max(a, b) <= Math.min(a, b) + tolerance
}

export interface FidelityReproduction {
  readonly status: 'match' | 'borderline' | 'mismatch'
  readonly mismatches: readonly string[]
  readonly borderline: readonly string[]
}

/** Compare two verified reports. Engine versions may change across reproductions. */
export function checkFidelityReproduction(
  recorded: LookFidelityReport,
  actual: LookFidelityReport,
): FidelityReproduction {
  const mismatches: string[] = []
  const borderline: string[] = []
  for (const field of [
    'look_sha256',
    'artifact',
    'target',
    'test_set',
    'metric',
    'reference',
    'exact_eligibility',
    'thresholds_version',
  ] as const) {
    if (canonicalizeJson(recorded[field]) !== canonicalizeJson(actual[field]))
      mismatches.push(field)
  }
  let crossedGate = false
  for (const layer of ['encoding', 'pipeline'] as const) {
    const a = recorded[layer]
    const b = actual[layer]
    if (!a || !b) {
      if (a !== b) mismatches.push(layer)
      continue
    }
    for (const group of ['overall', ...TEST_SET_CLASSES] as const) {
      const left = group === 'overall' ? a.overall : a.classes[group]
      const right = group === 'overall' ? b.overall : b.classes[group]
      const path =
        group === 'overall' ? `${layer}.overall` : `${layer}.classes.${group}`
      if (left.n !== right.n) mismatches.push(`${path}.n`)
      for (const key of ['p50', 'p95', 'p99', 'max', 'mean'] as const) {
        const x = left[key]
        const y = right[key]
        const field = `${path}.${key}`
        if (!agrees(x, y)) {
          mismatches.push(field)
          continue
        }
        const gate = FIDELITY_GATES.find(
          (g) => g.group === group && g.stat === key,
        )
        if (
          gate?.limits.some(
            (limit) => limit !== null && (agrees(x, limit) || agrees(y, limit)),
          )
        ) {
          borderline.push(field)
          if (
            gate.limits.some(
              (limit) =>
                limit !== null &&
                Math.min(x, y) <= limit &&
                Math.max(x, y) > limit,
            )
          )
            crossedGate = true
        }
      }
    }
  }
  if (
    recorded.pipeline &&
    actual.pipeline &&
    canonicalizeJson(recorded.pipeline.model) !==
      canonicalizeJson(actual.pipeline.model)
  )
    mismatches.push('pipeline.model')
  if (recorded.verdict !== actual.verdict) {
    if (crossedGate) borderline.push('verdict')
    else mismatches.push('verdict')
  }
  const status = mismatches.length
    ? 'mismatch'
    : borderline.length
      ? 'borderline'
      : 'match'
  return { status, mismatches, borderline }
}
