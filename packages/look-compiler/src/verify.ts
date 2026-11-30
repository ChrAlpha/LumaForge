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
import type {
  AnyCompileTarget,
  RegisteredCompileTarget,
} from './targets/registry'
import { artifactTarget } from './targets/registry'

export class ArtifactRecognitionError extends Error {
  constructor(
    readonly code: 'unrecognized-artifact' | 'format-not-applicable',
    message: string,
  ) {
    super(message)
    this.name = 'ArtifactRecognitionError'
  }
}

/**
 * Select the target by the bytes, then decode and hash once, including when
 * the same bytes have several reference reports. Bytes no target recognizes
 * are still decoded by the target the caller expects (a cube format, a card
 * name, a store path), so a damaged artifact fails as that artifact.
 */
export async function prepareArtifactVerification(
  bytes: Uint8Array,
  format?: CubeFormat,
  expected?: RegisteredCompileTarget,
) {
  const registered =
    artifactTarget(bytes) ??
    expected ??
    (format === undefined ? undefined : panasonicLumixCube)
  if (!registered)
    throw new ArtifactRecognitionError(
      'unrecognized-artifact',
      'No compile target recognizes this file.',
    )
  const target: AnyCompileTarget = registered
  if (format !== undefined && target !== panasonicLumixCube)
    throw new ArtifactRecognitionError(
      'format-not-applicable',
      `A cube format does not apply to a ${target.id} artifact.`,
    )
  const decoded = await decodeArtifact(bytes, (input) =>
    target === panasonicLumixCube
      ? panasonicLumixCube.decode(input, format)
      : target.decode(input),
  )
  return {
    target: registered,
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

export async function verifyArtifact(
  look: Look,
  bytes: Uint8Array,
  options: {
    format?: CubeFormat
    report?: LookFidelityReport
    expected?: RegisteredCompileTarget
  } = {},
) {
  return (
    await prepareArtifactVerification(bytes, options.format, options.expected)
  ).verify(look, options.report)
}
