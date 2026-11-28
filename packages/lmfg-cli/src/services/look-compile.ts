import { constants } from 'node:fs'
import { copyFile, readdir, readFile } from 'node:fs/promises'
import { basename, join, parse, resolve } from 'node:path'

import {
  compileLook,
  panasonicLumixCube as target,
  verifyArtifact,
} from '@lumaforge/look-compiler'
import { LOOK_INTENSITY_BOUNDS } from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LutContractInput } from '../schemas/params'
import {
  ensureDir,
  fileExists,
  writeFileAtomic,
  writeJsonAtomic,
} from '../workspace/atomic-fs'
import { toFileUri, workspacePaths } from '../workspace/paths'
import { readFidelityReport, workspaceCompilations } from './compiled-reports'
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
    if (item.artifact_path && item.filename)
      occupied.set(item.filename.toUpperCase(), parse(item.artifact_path).name)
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
  const occupied = await occupiedFilenames(input.root)
  const id = record.look_sha256
  const directory =
    input.out === undefined ? null : resolve(input.cwd, input.out)
  for (;;) {
    const { artifact, report, refusal } = await compileLook(
      look,
      target,
      {
        title: record.title,
        occupied,
        intensity: input.intensity,
        acceptApproximate: input.acceptApproximate,
      },
      input.signal,
    )
    const reportPath =
      report &&
      workspacePaths.fidelityReport(
        input.root,
        id,
        target.id,
        report.artifact?.sha256 ?? report.report_sha256,
      )
    if (!artifact || !report || !reportPath) {
      if (report && reportPath) await writeJsonAtomic(reportPath, report)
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
    // Publish the authenticated report first. A failed write can be retried with the same digest.
    await writeJsonAtomic(reportPath, report)
    await writeFileAtomic(path, artifact.bytes)
    const cardPath =
      directory &&
      (await deliverToCard(path, directory, artifact.filename, artifact.sha256))
    if (directory && cardPath === null) {
      occupied.set(artifact.filename, null)
      continue
    }
    return {
      look_sha256: id,
      target: report.target,
      artifact: {
        path,
        uri: toFileUri(path),
        filename: artifact.filename,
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
}

export async function verifyCompiledLook(input: {
  root: string
  cwd: string
  artifact: string
  look?: string
  report?: string
}) {
  const path = resolve(input.cwd, input.artifact)
  const bytes = await readFile(path)
  const { dir, name } = parse(path)
  const adjacent = join(dir, `${name}.fidelity.json`)
  let reportPath =
    input.report !== undefined
      ? resolve(input.cwd, input.report)
      : (await fileExists(adjacent))
        ? adjacent
        : null
  const reference =
    input.look && (await loadStoredLook(input.root, input.look, input.cwd))
  if (!reportPath) {
    const entries = await workspaceCompilations(
      input.root,
      reference ? reference.record.look_sha256 : undefined,
    )
    const digestName = `${sha256Hex(bytes)}.fidelity.json`
    const byDigest = entries.filter(
      (item) => basename(item.report_path) === digestName,
    )
    const matches = byDigest.length
      ? byDigest
      : entries.filter(
          (item) =>
            item.filename?.toUpperCase() === basename(path).toUpperCase(),
        )
    if (matches.length > 1)
      throw new LmfgError('args.invalid', {
        message:
          'More than one stored report matches. Select one with --report.',
      })
    reportPath = matches[0]?.report_path ?? null
  }
  const recorded = reportPath ? await readFidelityReport(reportPath) : undefined
  if (!reference && !recorded)
    throw new LmfgError('args.invalid', {
      message:
        'A third-party artifact requires --look. A compiled artifact can also be verified with --report.',
    })
  const { look } =
    reference || (await loadStoredLook(input.root, recorded!.look_sha256))
  try {
    const result = verifyArtifact(look, bytes, {
      filename: basename(path),
      report: recorded,
    })
    if (result.comparison?.status === 'mismatch')
      throw new LmfgError('verify.mismatch', {
        message: 'The artifact does not reproduce the recorded fidelity.',
        details: { comparison: result.comparison, report: result.report },
      })
    return result
  } catch (error) {
    if (error instanceof LmfgError) throw error
    throw new LmfgError('verify.mismatch', {
      message:
        error instanceof Error ? error.message : 'Invalid target artifact.',
      cause: error,
    })
  }
}
