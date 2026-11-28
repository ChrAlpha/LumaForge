import type { CubeFormat, Look } from '@lumaforge/luma-color-runtime'

import { decodeArtifact, measureArtifact } from './compile'
import { parseLookFidelityReport } from './report'
import type { LookFidelityReport } from './report-schema'
import { checkFidelityReproduction } from './reproduction'
import { panasonicLumixCube } from './targets/panasonic-lumix'

/** Decode and hash once, including when the same bytes have several reference reports. */
export function prepareArtifactVerification(
  bytes: Uint8Array,
  format?: CubeFormat,
) {
  const target = panasonicLumixCube
  const decoded = decodeArtifact(bytes, (input) => target.decode(input, format))
  return {
    sha256: decoded.identity.sha256,
    verify(look: Look, recorded?: LookFidelityReport) {
      const parsed = recorded && parseLookFidelityReport(recorded)
      if (parsed && !parsed.ok) throw new Error(parsed.message)
      const baseline = parsed?.report
      const acceptance = target.accepts(look)
      if (!acceptance.accepted) throw new Error(acceptance.message)
      const report = measureArtifact(
        look,
        target,
        decoded,
        baseline?.reference.intensity ?? 1,
      )
      return {
        report,
        comparison: baseline
          ? checkFidelityReproduction(baseline, report)
          : null,
      }
    },
  }
}

export function verifyArtifact(
  look: Look,
  bytes: Uint8Array,
  options: { format?: CubeFormat; report?: LookFidelityReport } = {},
) {
  return prepareArtifactVerification(bytes, options.format).verify(
    look,
    options.report,
  )
}
