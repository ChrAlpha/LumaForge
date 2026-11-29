import type { CubeFormat, Look } from '@lumaforge/luma-color-runtime'
import {
  fingerprintLook,
  lookIdentity,
} from '@lumaforge/render-engine/manifest'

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
      // Resampling is a fact about a fit. Reproduce it only for the same
      // artifact, look and target that the recorded fit describes.
      const knownFit =
        baseline?.exact_eligibility?.nodes === 'resampled' &&
        baseline.artifact?.sha256 === decoded.identity.sha256 &&
        baseline.target.id === target.id &&
        baseline.target.version === target.version &&
        baseline.look_sha256 === fingerprintLook(lookIdentity(look))
      const report = measureArtifact(look, target, decoded, {
        intensity: baseline?.reference.intensity ?? 1,
        knownFit,
      })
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
