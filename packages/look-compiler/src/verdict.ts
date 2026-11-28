import type {
  ExactEligibility,
  FidelityStats,
  PipelineFidelity,
} from './fidelity-layer'

export const VERDICTS = ['exact', 'close', 'approximate', 'refused'] as const
export type FidelityVerdict = (typeof VERDICTS)[number]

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
  encoding: FidelityStats | null,
  pipeline: PipelineFidelity | null,
  eligibility: ExactEligibility | null,
): FidelityVerdict {
  if (!pipeline) return 'refused'
  const pipelineRank = VERDICTS.indexOf(layerVerdict(pipeline))
  const encodingRank = encoding ? VERDICTS.indexOf(layerVerdict(encoding)) : 0
  const eligible =
    pipeline.model.validation === 'spec' && eligibility?.nodes === 'copied'
  return VERDICTS[
    Math.max(
      pipelineRank,
      encodingRank,
      eligible ? 0 : VERDICTS.indexOf('close'),
    )
  ]
}

export function formatFidelityVerdict(report: {
  readonly pipeline: PipelineFidelity | null
  readonly verdict: FidelityVerdict
}): string {
  return report.pipeline?.model.validation === 'unverified'
    ? `${report.verdict} (model unverified)`
    : report.verdict
}
