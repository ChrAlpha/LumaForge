import { readFile } from 'node:fs/promises'
import { basename, relative, resolve, sep } from 'node:path'

import type {
  AnyCompileTarget,
  CompileResult,
  RegisteredCompileTarget,
  TargetDelivery,
  TargetOptions,
} from '@lumaforge/look-compiler'
import {
  AdobeRgbTableError,
  ArtifactRecognitionError,
  compileLook,
  compileTargetById,
  prepareArtifactVerification,
  resolveTargetOptions,
  TargetOptionError,
} from '@lumaforge/look-compiler'
import {
  LOOK_INTENSITY_BOUNDS,
  LumixPhotoStyleError,
} from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput } from '../schemas/params'
import { writeFileAtomic } from '../workspace/atomic-fs'
import { toFileUri, workspacePaths } from '../workspace/paths'
import { deliverCompiledCube } from './card-delivery'
import { readCardNameClaim } from './compiled-names'
import {
  readFidelityReport,
  recordAcceptedCompilation,
  storeFidelityReport,
  verificationReports,
} from './compiled-reports'
import { repairAction, requireCubeFormat } from './look'
import { loadStoredLook, prepareCompileLook, storeLook } from './look-store'
import { deliverProfile } from './profile-delivery'

interface CompileRequest {
  cwd: string
  root: string
  look: string
  target: string
  contract?: LutContractInput
  intensity?: number
  acceptApproximate?: boolean
  /** Named target options as given (`--target-option name=value`). */
  targetOptions?: Readonly<Record<string, string | number>>
  out?: string
  signal: AbortSignal
}

function requireTarget(id: string): RegisteredCompileTarget {
  const target = compileTargetById(id)
  if (!target)
    throw new LmfgError('compile.target_unsupported', {
      message: `Unsupported compile target: ${id}.`,
    })
  return target
}

function requireTargetOptions(
  target: RegisteredCompileTarget,
  requested: CompileRequest['targetOptions'],
) {
  try {
    return resolveTargetOptions(target, requested)
  } catch (error) {
    if (error instanceof TargetOptionError)
      throw new LmfgError('args.invalid', { message: error.message })
    throw error
  }
}

export async function planLookCompilation(input: CompileRequest): Promise<
  Awaited<ReturnType<typeof prepareCompileLook>> & {
    target: RegisteredCompileTarget
    targetOptions: TargetOptions
  }
> {
  const target = requireTarget(input.target)
  const targetOptions = requireTargetOptions(target, input.targetOptions)
  if (
    input.intensity !== undefined &&
    (!Number.isFinite(input.intensity) ||
      input.intensity < LOOK_INTENSITY_BOUNDS.min ||
      input.intensity > LOOK_INTENSITY_BOUNDS.max)
  )
    throw new LmfgError('args.invalid', {
      message: 'Look intensity must be between 0 and 1.',
    })
  const prepared = await prepareCompileLook(
    input.root,
    input.look,
    input.cwd,
    input.contract,
  )
  return { ...prepared, target, targetOptions }
}

/** Deliver through the target's delivery kind, returning the delivered name. */
async function deliverArtifact(
  target: RegisteredCompileTarget,
  input: CompileRequest,
  record: { title: string; look_sha256: string },
  artifact: NonNullable<CompileResult['artifact']>,
) {
  const directory =
    input.out === undefined ? null : resolve(input.cwd, input.out)
  const delivery: TargetDelivery = target.delivery
  switch (delivery.kind) {
    case 'card-root': {
      const { claim, path } = await deliverCompiledCube(
        input.root,
        delivery.cardFilename,
        record.title,
        artifact,
        directory,
        input.signal,
      )
      return { filename: claim.filename, path }
    }
    case 'camera-raw-profiles': {
      const filename = delivery.filename(record.title, record.look_sha256)
      return {
        filename,
        path:
          directory === null
            ? null
            : await deliverProfile(directory, filename, artifact.bytes),
      }
    }
  }
}

export async function compileStoredLook(input: CompileRequest) {
  const { target, ...prepared } = await planLookCompilation(input)
  let reference = { look: prepared.look, record: prepared.record }
  if (prepared.incoming) {
    const stored = await storeLook(
      input.root,
      prepared.incoming,
      prepared.record,
    )
    if (stored.source_status !== 'stored')
      reference = await loadStoredLook(input.root, stored.look_sha256)
  }
  const { look, record } = reference
  const id = record.look_sha256
  const { artifact, report, refusal } = await compileLook(
    look,
    target as AnyCompileTarget,
    {
      title: record.title,
      intensity: input.intensity,
      acceptApproximate: input.acceptApproximate,
      targetOptions: input.targetOptions,
    },
    input.signal,
  ).catch((error) => {
    if (error instanceof LumixPhotoStyleError)
      throw new LmfgError('look.parse_failed', {
        message: error.message,
        details: { issue: error.code },
        suggestedNextActions: [repairAction],
        cause: error,
      })
    throw error
  })
  const reportPath = report && (await storeFidelityReport(input.root, report))
  if (!artifact || !report || !reportPath) {
    throw new LmfgError(
      refusal?.reason === 'approximate-not-accepted'
        ? 'compile.approximate_not_accepted'
        : 'compile.refused',
      {
        message: refusal?.message ?? 'Look compilation failed.',
        details: {
          reason: refusal?.reason,
          verdict: report?.verdict,
          encoding: report?.encoding,
          pipeline: report?.pipeline,
          report_sha256: report?.report_sha256,
          report_path: reportPath,
        },
      },
    )
  }
  const path = workspacePaths.compiledArtifact(
    input.root,
    id,
    target,
    artifact.sha256,
  )
  await writeFileAtomic(path, artifact.bytes)
  const delivered = await deliverArtifact(
    target,
    input,
    record,
    artifact,
  ).catch((error) => {
    // The measurement is stored; name it beside the conflicting file.
    if (error instanceof LmfgError && error.code === 'compile.out_conflict')
      throw new LmfgError(error.code, {
        message: error.message,
        details: {
          ...error.details,
          report_path: reportPath,
          report_sha256: report.report_sha256,
        },
        suggestedNextActions: error.suggestedNextActions,
        cause: error,
      })
    throw error
  })
  const { filename } = delivered
  await recordAcceptedCompilation(input.root, report, {
    sha256: artifact.sha256,
    filename,
  })
  return {
    look_sha256: id,
    target: report.target,
    artifact: {
      path,
      uri: toFileUri(path),
      filename,
      sha256: artifact.sha256,
      byte_size: artifact.bytes.byteLength,
      media_type: artifact.mediaType,
    },
    fidelity: {
      verdict: report.verdict,
      encoding: report.encoding,
      pipeline: report.pipeline,
      report_path: reportPath,
      report_sha256: report.report_sha256,
    },
    labels: report.labels,
    delivery: {
      kind: target.delivery.kind,
      constraints: target.delivery.constraints,
      path: delivered.path,
    },
  }
}

/** The target a workspace store path names: looks/<look>/compiled/<target>/<file>. */
function storedTarget(root: string, path: string) {
  const parts = relative(workspacePaths.looks(root), path).split(sep)
  return parts.length === 4 && parts[1] === 'compiled'
    ? compileTargetById(parts[2])
    : undefined
}

export async function verifyCompiledLook(input: {
  root: string
  cwd: string
  artifact: string
  look?: string
  report?: string
  format?: string
}) {
  const path = resolve(input.cwd, input.artifact)
  const bytes = await readFile(path)
  const format =
    input.format === undefined
      ? undefined
      : requireCubeFormat(basename(path), input.format)
  const assigned = await readCardNameClaim(input.root, basename(path))
  try {
    const artifact = await prepareArtifactVerification(
      bytes,
      format,
      assigned?.target ?? storedTarget(input.root, path),
    )
    if (assigned && artifact.sha256 !== assigned.sha256) {
      throw new LmfgError('verify.mismatch', {
        message:
          'The file differs from the artifact assigned to this card name.',
        details: {
          filename: assigned.filename,
          expected_sha256: assigned.sha256,
          actual_sha256: artifact.sha256,
        },
      })
    }
    const reference = input.look
      ? await loadStoredLook(input.root, input.look, input.cwd)
      : undefined
    const recorded =
      input.report !== undefined
        ? [await readFidelityReport(resolve(input.cwd, input.report))]
        : await verificationReports(
            input.root,
            artifact.target,
            path,
            artifact.sha256,
            reference?.record.look_sha256,
          )
    const results = []
    if (!recorded.length) {
      if (!reference)
        throw new LmfgError('args.invalid', {
          message: 'A third-party artifact requires --look or --report.',
        })
      results.push({
        recorded_report_sha256: null,
        ...artifact.verify(reference.look),
      })
    } else {
      for (const baseline of recorded) {
        const { look } =
          reference ?? (await loadStoredLook(input.root, baseline.look_sha256))
        results.push({
          recorded_report_sha256: baseline.report_sha256,
          ...artifact.verify(look, baseline),
        })
      }
    }
    if (results.some((item) => item.comparison?.status === 'mismatch'))
      throw new LmfgError('verify.mismatch', {
        message: 'The artifact does not reproduce its recorded fidelity.',
        details: { results },
      })
    return { results }
  } catch (error) {
    if (error instanceof LmfgError) throw error
    if (error instanceof ArtifactRecognitionError)
      throw new LmfgError(
        error.code === 'unrecognized-artifact'
          ? 'look.format_unsupported'
          : 'args.invalid',
        { message: error.message, cause: error },
      )
    const issue =
      error instanceof LumixPhotoStyleError ||
      error instanceof AdobeRgbTableError
        ? error.code
        : undefined
    throw new LmfgError('verify.mismatch', {
      message:
        error instanceof Error ? error.message : 'Invalid target artifact.',
      cause: error,
      details: {
        ...(assigned && {
          filename: assigned.filename,
          expected_sha256: assigned.sha256,
          actual_sha256: sha256Hex(bytes),
        }),
        ...(issue && { issue }),
      },
      ...(issue && {
        suggestedNextActions: [
          error instanceof AdobeRgbTableError
            ? 'Repair or replace the .xmp file.'
            : repairAction,
        ],
      }),
    })
  }
}
