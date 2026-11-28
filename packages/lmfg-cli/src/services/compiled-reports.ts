import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import type { LookFidelityReport } from '@lumaforge/look-compiler'
import {
  panasonicLumixCube,
  parseLookFidelityReport,
} from '@lumaforge/look-compiler'

import { LmfgError } from '../protocol/errors'
import {
  ensureDir,
  fileExists,
  listDirs,
  listFiles,
  readJson,
  renameWithRetry,
} from '../workspace/atomic-fs'
import { assertPortablePathSegment, workspacePaths } from '../workspace/paths'

export async function readFidelityReport(path: string) {
  let value: unknown
  try {
    value = await readJson(path)
  } catch (error) {
    if (!(error instanceof LmfgError) || error.code !== 'schema.invalid')
      throw error
    throw new LmfgError('verify.mismatch', {
      message: error.message,
      cause: error,
    })
  }
  const parsed = parseLookFidelityReport(value)
  if (!parsed.ok)
    throw new LmfgError('verify.mismatch', {
      message: parsed.message,
      details: { path },
    })
  return parsed.report
}

function misplaced(path: string) {
  return new LmfgError('verify.mismatch', {
    message: 'Fidelity report does not match its store record.',
    details: { path },
  })
}

/** Publish a complete, nonempty digest directory. A racing rename cannot replace its winner. */
export async function storeFidelityReport(
  root: string,
  report: LookFidelityReport,
) {
  const path = workspacePaths.fidelityReport(
    root,
    report.look_sha256,
    report.target.id,
    report.report_sha256,
  )
  if (!(await fileExists(path))) {
    const dir = dirname(path)
    const parent = dirname(dir)
    await ensureDir(parent)
    const stage = await mkdtemp(join(parent, '.report-'))
    try {
      await writeFile(
        join(stage, basename(path)),
        `${JSON.stringify(report, null, 2)}\n`,
      )
      try {
        await renameWithRetry(stage, dir)
        return path
      } catch (error) {
        if (!(await fileExists(path))) throw error
      }
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
  if ((await readFidelityReport(path)).report_sha256 !== report.report_sha256)
    throw misplaced(path)
  return path
}

/** Set membership is a zero-byte, exclusively created entry. Concurrent accepts only add entries. */
export async function recordAcceptedCompilation(
  root: string,
  report: LookFidelityReport,
  artifactSha: string,
  filename: string,
) {
  const dir = workspacePaths.acceptedCompilations(
    root,
    report.look_sha256,
    report.target.id,
    artifactSha,
  )
  await ensureDir(dir)
  const path = join(
    dir,
    `${report.report_sha256}.${assertPortablePathSegment(filename)}`,
  )
  try {
    await writeFile(path, '', { flag: 'wx' })
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
      !(await fileExists(path))
    )
      throw error
  }
}

export async function listedCompilations(root: string, lookId: string) {
  const target = panasonicLumixCube.id
  const items = []
  for (const name of (
    await listDirs(workspacePaths.lookCompiled(root, lookId, target))
  ).sort()) {
    const artifactSha = /^([a-f0-9]{64})\.accepted$/.exec(name)?.[1]
    if (!artifactSha) continue
    const dir = workspacePaths.acceptedCompilations(
      root,
      lookId,
      target,
      artifactSha,
    )
    const filesByReport = new Map<string, string[]>()
    for (const entry of (await listFiles(dir)).sort()) {
      const match = /^([a-f0-9]{64})\.([A-Z0-9]{1,8}\.CUBE)$/.exec(entry)
      if (!match) continue
      const [, hash, filename] = match
      const names = filesByReport.get(hash) ?? []
      names.push(filename)
      filesByReport.set(hash, names)
    }
    for (const [hash, filenames] of filesByReport) {
      const path = workspacePaths.fidelityReport(root, lookId, target, hash)
      const report = await readFidelityReport(path)
      if (
        report.report_sha256 !== hash ||
        report.look_sha256 !== lookId ||
        report.target.id !== target ||
        report.artifact?.sha256 !== artifactSha ||
        report.verdict === 'refused'
      )
        throw misplaced(path)
      items.push({
        report,
        target,
        look_sha256: lookId,
        artifact_sha256: artifactSha,
        artifact_path: workspacePaths.compiledCube(
          root,
          lookId,
          target,
          artifactSha,
        ),
        filenames,
        report_path: path,
        report_sha256: hash,
        verdict: report.verdict,
      })
    }
  }
  return items
}

export async function workspaceCompilations(root: string) {
  const items = []
  for (const id of (await listDirs(workspacePaths.looks(root))).sort()) {
    if (/^[a-f0-9]{64}$/.test(id))
      items.push(...(await listedCompilations(root, id)))
  }
  return items
}
