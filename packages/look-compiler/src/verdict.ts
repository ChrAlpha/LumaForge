import type {
  FidelityStats,
  FidelityVerdict,
  LookFidelityReport,
} from './report-schema'
import { VERDICTS } from './report-schema'

// Each column is a verdict in strictness order. A null limit leaves that statistic ungated.
export const FIDELITY_GATES = [
  { group: 'overall', stat: 'p50', limits: [0.25, 1, 2.5] },
  { group: 'overall', stat: 'p95', limits: [0.5, 2, 6] },
  { group: 'overall', stat: 'max', limits: [1.5, null, null] },
  { group: 'gray', stat: 'p95', limits: [0.5, 1.5, 4] },
  { group: 'skin', stat: 'p95', limits: [0.5, 2, 5] },
] as const

function layerVerdict(stats: FidelityStats): FidelityVerdict {
  for (const [i, verdict] of VERDICTS.entries()) {
    if (verdict === 'refused') break
    const passes = FIDELITY_GATES.every(({ group, stat, limits }) => {
      const limit = limits[i]
      const values = group === 'overall' ? stats.overall : stats.classes[group]
      return limit === null || values[stat] <= limit
    })
    if (passes) return verdict
  }
  return 'refused'
}

export function fidelityVerdict(
  encoding: LookFidelityReport['encoding'],
  pipeline: LookFidelityReport['pipeline'],
): FidelityVerdict {
  if (!encoding && !pipeline) return 'refused'
  const ranks = [pipeline?.model.validation === 'unverified' ? 1 : 0]
  if (encoding) ranks.push(VERDICTS.indexOf(layerVerdict(encoding)))
  if (pipeline) ranks.push(VERDICTS.indexOf(layerVerdict(pipeline)))
  return VERDICTS[Math.max(...ranks)]
}

export function formatFidelityVerdict(
  report: Pick<LookFidelityReport, 'pipeline' | 'verdict'>,
): string {
  return report.pipeline?.model.validation === 'unverified'
    ? `${report.verdict} (model unverified)`
    : report.verdict
}
