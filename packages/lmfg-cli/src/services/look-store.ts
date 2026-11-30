import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import type { ResolvedLook } from '@lumaforge/look-compiler'
import { isLookRecordText } from '@lumaforge/look-compiler'
import { resolveLookRenditions } from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import {
  lookSourceSha256,
  parseLookRecord,
} from '@lumaforge/render-engine/manifest'

import { LmfgError } from '../protocol/errors'
import type { LookReference, LutContractInput } from '../schemas/params'
import type { LookIngestResult, LookShowResult } from '../schemas/results'
import {
  ensureDir,
  fileExists,
  listDirs,
  readJson,
  renameWithRetry,
  writeFileAtomic,
} from '../workspace/atomic-fs'
import { workspacePaths } from '../workspace/paths'
import { storedRecordError } from '../workspace/record-validation'
import { listedCompilations } from './compiled-reports'
import type { LoadedLookFile } from './look'
import {
  contractInputFromLook,
  loadLookFile,
  readLookSourceBytes,
  resolveFileLook,
} from './look'

const LOOK_ID = /^[0-9a-f]{64}$/

async function readRecord(path: string, id?: string): Promise<LookRecord> {
  let value: unknown
  try {
    value = await readJson(path)
  } catch (error) {
    if (error instanceof LmfgError && error.code === 'file.not_found')
      throw new LmfgError('look.not_found', {
        message: `Look record not found: ${path}`,
        cause: error,
      })
    throw error
  }
  const result = parseLookRecord(value)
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

function locateLook(ref: string, root: string, cwd: string) {
  const id = LOOK_ID.test(ref) ? ref : undefined
  const path = id ? workspacePaths.lookRecordFile(root, id) : resolve(cwd, ref)
  return { path, id }
}

export async function showLook(ref: string, root: string, cwd: string) {
  const { path, id } = locateLook(ref, root, cwd)
  const record = await readRecord(path, id)
  return {
    ...describe(record, path),
    compiled: (await listedCompilations(root, record.look_sha256)).map(
      ({ report: _report, ...entry }) => entry,
    ),
  }
}

export async function listLooks(root: string) {
  const looks: LookShowResult[] = []
  for (const id of await listDirs(workspacePaths.looks(root))) {
    if (LOOK_ID.test(id)) looks.push(await showLook(id, root, root))
  }
  return { looks }
}

async function retainLookSource(
  path: string,
  firstHash: string,
  incoming: LoadedLookFile,
): Promise<LookIngestResult['source_status']> {
  if (incoming.sha256 !== firstHash) return 'different-source'
  if ((await readLookSourceBytes(path))?.sha256 === firstHash)
    return 'same-source'
  await writeFileAtomic(path, incoming.bytes)
  return 'repaired'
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
        workspacePaths.lookSourceFile(root, stageId, record.provenance.source),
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
  const status = stored
    ? 'stored'
    : await retainLookSource(
        workspacePaths.lookSourceFile(root, id, first.provenance.source),
        firstHash,
        loaded,
      )
  return {
    ...describe(record, path),
    stored_source_sha256: firstHash,
    source_status: status,
  }
}

async function readLookPair(path: string, id?: string) {
  const record = await readRecord(path, id)
  const loaded = await loadLookFile(
    workspacePaths.lookSourceForRecord(path, record.provenance.source),
    dirname(path),
    {
      expectedSha256: lookSourceSha256(record.provenance.source),
      recordedFormat:
        record.provenance.source.kind === 'file'
          ? record.provenance.source.format
          : undefined,
    },
  )
  const rebuilt = resolveFileLook(
    loaded,
    contractInputFromLook(record.identity.contract),
  )
  if (rebuilt.record.look_sha256 !== record.look_sha256)
    throw new LmfgError('look.identity_mismatch', {
      message: `The stored source does not match look ${record.look_sha256}.`,
    })
  return { look: rebuilt.look, record, loaded }
}

export async function loadStoredLook(
  root: string,
  ref: string,
  cwd = root,
): Promise<ResolvedLook> {
  const { path, id } = locateLook(ref, root, cwd)
  const { look, record } = await readLookPair(path, id)
  return { look, record }
}

/**
 * A compile path names a look record when it holds JSON declaring the record
 * schema, which only lmfg writes. Every other path is a look source, read by
 * the same rules as ingest.
 */
async function isLookRecordFile(path: string): Promise<boolean> {
  try {
    return isLookRecordText(new TextDecoder().decode(await readFile(path)))
  } catch {
    return false
  }
}

/** Validate the entire incoming pair before a compile may publish anything in the chosen workspace. */
export async function prepareCompileLook(
  root: string,
  ref: string,
  cwd: string,
  contract?: LutContractInput,
) {
  if (!LOOK_ID.test(ref) && !(await isLookRecordFile(resolve(cwd, ref)))) {
    const incoming = await loadLookFile(ref, cwd)
    // A Camera Raw profile and a recipe state their own contracts; a CUBE needs one.
    if (
      !contract &&
      (incoming.format === 'cube' || incoming.format === 'lumix-cube')
    )
      throw new LmfgError('look.contract.incomplete', {
        message:
          'Compiling a CUBE path requires --contract or --contract-json.',
      })
    return { ...resolveFileLook(incoming, contract), incoming }
  }
  if (contract)
    throw new LmfgError('args.invalid', {
      message: 'Pass --contract with a look source path, not a look record.',
    })
  const { path, id } = locateLook(ref, root, cwd)
  const { look, record, loaded } = await readLookPair(path, id)
  const local = path === workspacePaths.lookRecordFile(root, record.look_sha256)
  return { look, record, incoming: local ? null : loaded }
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
