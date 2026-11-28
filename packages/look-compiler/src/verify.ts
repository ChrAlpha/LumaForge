import type { Look } from '@lumaforge/luma-color-runtime'

import { measureArtifact } from './compile'
import { parseLookFidelityReport } from './report'
import type { LookFidelityReport } from './report-schema'
import { checkFidelityReproduction } from './reproduction'
import { panasonicLumixCube } from './targets/panasonic-lumix'

/** Re-measure a tagged artifact using its bytes and the original look on this engine. */
export function verifyArtifact(
  look: Look,
  bytes: Uint8Array,
  options: { filename: string; report?: LookFidelityReport },
) {
  const parsed =
    options.report === undefined
      ? undefined
      : parseLookFidelityReport(options.report)
  if (parsed && !parsed.ok) throw new Error(parsed.message)
  const recorded = parsed?.report
  const target = panasonicLumixCube
  const acceptance = target.accepts(look)
  if (!acceptance.accepted) throw new Error(acceptance.message)
  const report = measureArtifact(
    look,
    target,
    bytes,
    recorded?.artifact?.filename ?? options.filename,
    recorded?.reference.intensity ?? 1,
  )
  return {
    report,
    comparison: recorded ? checkFidelityReproduction(recorded, report) : null,
  }
}
