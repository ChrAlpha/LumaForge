import { join } from 'node:path'

import {
  panasonicLumixCube,
  parseLookFidelityReport,
} from '@lumaforge/look-compiler'

import { LmfgError } from '../protocol/errors'
import {
  fileExists,
  listDirs,
  listFiles,
  readJson,
} from '../workspace/atomic-fs'
import { workspacePaths } from '../workspace/paths'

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

export async function listedCompilations(root: string, lookId: string) {
  const target = panasonicLumixCube.id
  const dir = workspacePaths.lookCompiled(root, lookId, target)
  const items = []
  for (const name of (await listFiles(dir, '.fidelity.json')).sort()) {
    if (!/^[a-f0-9]{64}\.fidelity\.json$/.test(name)) continue
    const path = join(dir, name)
    const report = await readFidelityReport(path)
    if (
      report.look_sha256 !== lookId ||
      report.target.id !== target ||
      name !==
        `${report.artifact?.sha256 ?? report.report_sha256}.fidelity.json`
    )
      throw new LmfgError('verify.mismatch', {
        message: 'Fidelity report does not match its store location.',
        details: { path },
      })
    const artifact =
      report.artifact &&
      workspacePaths.compiledCube(root, lookId, target, report.artifact.sha256)
    items.push({
      target,
      report_path: path,
      report_sha256: report.report_sha256,
      verdict: report.verdict,
      filename: report.artifact?.filename ?? null,
      artifact_path: artifact && (await fileExists(artifact)) ? artifact : null,
    })
  }
  return items
}

export async function workspaceCompilations(root: string, lookId?: string) {
  const ids = lookId
    ? [lookId]
    : (await listDirs(workspacePaths.looks(root))).filter((id) =>
        /^[a-f0-9]{64}$/.test(id),
      )
  const items = []
  for (const id of ids) items.push(...(await listedCompilations(root, id)))
  return items
}
