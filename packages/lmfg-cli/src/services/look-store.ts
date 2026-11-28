import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import { resolveLookRenditions } from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import {
  lookSourceSha256,
  parseLookRecord,
} from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LookReference } from '../schemas/params'
import type { LookIngestResult, LookShowResult } from '../schemas/results'
import {
  ensureDir,
  fileExists,
  listDirs,
  readJson,
  renameWithRetry,
} from '../workspace/atomic-fs'
import { workspacePaths } from '../workspace/paths'
import { storedRecordError } from '../workspace/record-validation'
import type { LoadedLookFile, ResolvedLook } from './look'
import { contractInputFromLook, loadLookFile, resolveFileLook } from './look'

const LOOK_ID = /^[0-9a-f]{64}$/

async function readRecord(path: string, id?: string): Promise<LookRecord> {
  if (!(await fileExists(path)))
    throw new LmfgError('look.not_found', {
      message: `Look record not found: ${path}`,
    })
  const result = parseLookRecord(await readJson(path))
  if (!result.ok)
    throw storedRecordError(path, result.issues, 'look.identity_mismatch')
  if (id && result.record.look_sha256 !== id)
    throw new LmfgError('look.identity_mismatch', {
      message: `The look record at ${path} does not match its store ID.`,
    })
  return result.record
}

function describe(record: LookRecord, path: string): LookShowResult {
  const { contract } = record.identity
  return {
    look_sha256: record.look_sha256,
    title: record.title,
    record_path: path,
    contract,
    operator: record.identity.operator,
    ...record.provenance,
    renditions: resolveLookRenditions({ contract }),
  }
}

export async function showLook(ref: string, root: string, cwd: string) {
  const id = LOOK_ID.test(ref) ? ref : undefined
  const path = id ? workspacePaths.lookRecordFile(root, id) : resolve(cwd, ref)
  return describe(await readRecord(path, id), path)
}

export async function listLooks(root: string) {
  const looks: LookShowResult[] = []
  for (const id of await listDirs(workspacePaths.looks(root))) {
    if (LOOK_ID.test(id)) looks.push(await showLook(id, root, root))
  }
  return { looks }
}

/** Publish both files together. A concurrent winner's nonempty directory cannot be replaced. */
export async function storeLook(
  root: string,
  loaded: LoadedLookFile,
  record: LookRecord,
): Promise<LookIngestResult> {
  const id = record.look_sha256
  const path = workspacePaths.lookRecordFile(root, id)
  let stored = false
  if (!(await fileExists(path))) {
    const parent = workspacePaths.looks(root)
    await ensureDir(parent)
    const staged = await mkdtemp(join(parent, '.ingest-'))
    try {
      const stageId = basename(staged)
      await writeFile(
        workspacePaths.lookSourceFile(root, stageId),
        loaded.bytes,
      )
      await writeFile(
        workspacePaths.lookRecordFile(root, stageId),
        `${JSON.stringify(record, null, 2)}\n`,
      )
      try {
        await renameWithRetry(staged, workspacePaths.look(root, id))
        stored = true
      } catch (error) {
        if (!(await fileExists(path))) throw error
      }
    } finally {
      await rm(staged, { recursive: true, force: true })
    }
  }
  const first = stored ? record : await readRecord(path, id)
  const firstHash = lookSourceSha256(first.provenance.source)
  return {
    ...describe(record, path),
    stored_source_sha256: firstHash,
    source_status: stored
      ? 'stored'
      : firstHash === loaded.sha256
        ? 'same-source'
        : 'different-source',
  }
}

export async function loadStoredLook(
  root: string,
  id: string,
): Promise<ResolvedLook> {
  const record = await readRecord(workspacePaths.lookRecordFile(root, id), id)
  const loaded = await loadLookFile(
    workspacePaths.lookSourceFile(root, id),
    root,
    { expectedSha256: lookSourceSha256(record.provenance.source) },
  )
  const rebuilt = resolveFileLook(
    loaded,
    contractInputFromLook(record.identity.contract),
  )
  if (rebuilt.record.look_sha256 !== id)
    throw new LmfgError('look.identity_mismatch', {
      message: `The stored source does not match look ${id}.`,
    })
  return { look: rebuilt.look, record }
}

export async function resolveLookReference(
  reference: LookReference | null,
  cwd: string,
  root: string,
) {
  if (!reference) return null
  if ('id' in reference) return loadStoredLook(root, reference.id)
  return resolveFileLook(
    await loadLookFile(reference.path, cwd),
    reference.contract,
  )
}
