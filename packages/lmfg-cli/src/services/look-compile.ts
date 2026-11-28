import { constants } from 'node:fs'
import { copyFile, readdir, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import {
  compileLook,
  panasonicLumixCube as target,
  prepareArtifactVerification,
} from '@lumaforge/look-compiler'
import {
  LOOK_INTENSITY_BOUNDS,
  LumixPhotoStyleError,
} from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput } from '../schemas/params'
import { ensureDir, fileExists, writeFileAtomic } from '../workspace/atomic-fs'
import { toFileUri, workspacePaths } from '../workspace/paths'
import {
  readFidelityReport,
  recordAcceptedCompilation,
  storeFidelityReport,
  workspaceCompilations,
} from './compiled-reports'
import { repairAction, requireCubeFormat } from './look'
import { loadStoredLook, prepareCompileLook, storeLook } from './look-store'

interface CompileRequest {
  cwd: string
  root: string
  look: string
  target: string
  contract?: LutContractInput
  intensity?: number
  acceptApproximate?: boolean
  out?: string
  signal: AbortSignal
}

export async function planLookCompilation(input: CompileRequest) {
  if (input.target !== target.id)
    throw new LmfgError('compile.target_unsupported', {
      message: `Unsupported compile target: ${input.target}.`,
    })
  if (
    input.intensity !== undefined &&
    (!Number.isFinite(input.intensity) ||
      input.intensity < LOOK_INTENSITY_BOUNDS.min ||
      input.intensity > LOOK_INTENSITY_BOUNDS.max)
  )
    throw new LmfgError('args.invalid', {
      message: 'Look intensity must be between 0 and 1.',
    })
  return prepareCompileLook(input.root, input.look, input.cwd, input.contract)
}

async function occupiedFilenames(root: string) {
  const occupied = new Map<string, string | null>()
  for (const item of await workspaceCompilations(root))
    for (const name of item.filenames)
      occupied.set(name.toUpperCase(), item.artifact_sha256)
  return occupied
}

/** A card is a case-insensitive namespace. Exclusive creation also protects a concurrent writer. */
async function deliverToCard(
  source: string,
  directory: string,
  filename: string,
  sha256: string,
) {
  await ensureDir(directory)
  const entry = (await readdir(directory)).find(
    (name) => name.toUpperCase() === filename,
  )
  const path = join(directory, entry ?? filename)
  if (!entry) {
    try {
      await copyFile(source, path, constants.COPYFILE_EXCL)
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  if ((await fileExists(path)) && sha256Hex(await readFile(path)) === sha256)
    return path
  return null
}

export async function compileStoredLook(input: CompileRequest) {
  const prepared = await planLookCompilation(input)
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
    target,
    {
      title: record.title,
      intensity: input.intensity,
      acceptApproximate: input.acceptApproximate,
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
  const path = workspacePaths.compiledCube(
    input.root,
    id,
    target.id,
    artifact.sha256,
  )
  const occupied = await occupiedFilenames(input.root)
  await writeFileAtomic(path, artifact.bytes)
  const directory =
    input.out === undefined ? null : resolve(input.cwd, input.out)
  let filename = target.cardFilename(record.title, artifact.sha256, occupied)
  let cardPath: string | null = null
  if (directory) {
    for (;;) {
      cardPath = await deliverToCard(path, directory, filename, artifact.sha256)
      if (cardPath !== null) break
      occupied.set(filename, null)
      filename = target.cardFilename(record.title, artifact.sha256, occupied)
    }
  }
  await recordAcceptedCompilation(input.root, report, artifact.sha256, filename)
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
      kind: 'card-root',
      constraints: [
        'Use an alphanumeric basename of at most 8 characters on FAT32.',
      ],
      path: cardPath,
    },
  }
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
  try {
    const artifact = prepareArtifactVerification(bytes, format)
    const reference = input.look
      ? await loadStoredLook(input.root, input.look, input.cwd)
      : undefined
    let recorded
    if (input.report !== undefined)
      recorded = [await readFidelityReport(resolve(input.cwd, input.report))]
    else {
      const entries = await workspaceCompilations(input.root)
      const byPath = entries.filter((item) => item.artifact_path === path)
      const byHash = entries.filter(
        (item) => item.artifact_sha256 === artifact.sha256,
      )
      const matches = byPath.some(
        (item) => item.artifact_sha256 !== artifact.sha256,
      )
        ? byPath
        : byHash.length
          ? byHash
          : entries.filter((item) =>
              item.filenames.includes(basename(path).toUpperCase()),
            )
      const byLook =
        reference &&
        matches.filter(
          (item) => item.look_sha256 === reference.record.look_sha256,
        )
      recorded = (byLook?.length ? byLook : matches).map((item) => item.report)
    }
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
    throw new LmfgError('verify.mismatch', {
      message:
        error instanceof Error ? error.message : 'Invalid target artifact.',
      cause: error,
      ...(error instanceof LumixPhotoStyleError && {
        details: { issue: error.code },
        suggestedNextActions: [repairAction],
      }),
    })
  }
}
