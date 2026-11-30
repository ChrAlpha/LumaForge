import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

import type {
  LookFidelityReport,
  RegisteredCompileTarget,
} from '@lumaforge/look-compiler'
import {
  COMPILE_TARGETS,
  parseLookFidelityReport,
} from '@lumaforge/look-compiler'

import { LmfgError } from '../protocol/errors'
import {
  ensureDir,
  fileExists,
  listDirs,
  listFiles,
  publishImmutableFile,
  readJson,
} from '../workspace/atomic-fs'
import { assertPortablePathSegment, workspacePaths } from '../workspace/paths'

/** The artifact an accepted compile delivered, under its delivered name. */
interface DeliveredArtifact {
  readonly sha256: string
  readonly filename: string
}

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
  await publishImmutableFile(path, `${JSON.stringify(report, null, 2)}\n`)
  if ((await readFidelityReport(path)).report_sha256 !== report.report_sha256)
    throw misplaced(path)
  return path
}

/** Set membership is a zero-byte, exclusively created entry. Concurrent accepts only add entries. */
export async function recordAcceptedCompilation(
  root: string,
  report: LookFidelityReport,
  delivered: DeliveredArtifact,
) {
  const dir = workspacePaths.acceptedCompilations(
    root,
    report.look_sha256,
    report.target.id,
    delivered.sha256,
  )
  await ensureDir(dir)
  const path = join(
    dir,
    `${report.report_sha256}.${assertPortablePathSegment(delivered.filename)}`,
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

async function readAcceptedCompilations(
  root: string,
  lookId: string,
  target: RegisteredCompileTarget,
  artifactSha: string,
) {
  const dir = workspacePaths.acceptedCompilations(
    root,
    lookId,
    target.id,
    artifactSha,
  )
  const filesByReport = new Map<string, string[]>()
  for (const entry of await listFiles(dir)) {
    const match = /^([a-f0-9]{64})\.(.+)$/.exec(entry)
    if (!match) continue
    const [, hash, filename] = match
    if (!target.isDeliveredFilename(filename)) continue
    const names = filesByReport.get(hash) ?? []
    names.push(filename)
    filesByReport.set(hash, names)
  }
  const items = []
  for (const [hash, filenames] of filesByReport) {
    const path = workspacePaths.fidelityReport(root, lookId, target.id, hash)
    const report = await readFidelityReport(path)
    if (
      report.report_sha256 !== hash ||
      report.look_sha256 !== lookId ||
      report.target.id !== target.id ||
      report.artifact?.sha256 !== artifactSha ||
      report.verdict === 'refused'
    )
      throw misplaced(path)
    items.push({
      report,
      target: target.id,
      look_sha256: lookId,
      artifact_sha256: artifactSha,
      artifact_path: workspacePaths.compiledArtifact(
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
  return items
}

/** Every target's accepted compilations of one look. */
export async function listedCompilations(root: string, lookId: string) {
  const items = []
  for (const target of COMPILE_TARGETS) {
    const dir = workspacePaths.lookCompiled(root, lookId, target.id)
    for (const name of await listDirs(dir)) {
      const artifactSha = /^([a-f0-9]{64})\.accepted$/.exec(name)?.[1]
      if (artifactSha)
        items.push(
          ...(await readAcceptedCompilations(
            root,
            lookId,
            target,
            artifactSha,
          )),
        )
    }
  }
  return items
}

/** The accepted reports of this target's artifact, by digest or by its store path. */
export async function verificationReports(
  root: string,
  target: RegisteredCompileTarget,
  path: string,
  artifactSha: string,
  lookId?: string,
) {
  const looks = lookId
    ? [lookId]
    : (await listDirs(workspacePaths.looks(root))).filter((id) =>
        /^[a-f0-9]{64}$/.test(id),
      )
  // A canonical store path still identifies the accepted artifact if its file was replaced.
  const name = basename(path)
  const storedSha = name.endsWith(`.${target.extension}`)
    ? /^([a-f0-9]{64})\./.exec(name)?.[1]
    : undefined
  if (storedSha && storedSha !== artifactSha) {
    const storedLook = looks.find(
      (id) =>
        workspacePaths.compiledArtifact(root, id, target, storedSha) === path,
    )
    if (storedLook) {
      const entries = await readAcceptedCompilations(
        root,
        storedLook,
        target,
        storedSha,
      )
      if (entries.length) return entries.map((entry) => entry.report)
    }
  }
  const reports: LookFidelityReport[] = []
  for (const id of looks) {
    for (const { report } of await readAcceptedCompilations(
      root,
      id,
      target,
      artifactSha,
    ))
      reports.push(report)
  }
  return reports
}
