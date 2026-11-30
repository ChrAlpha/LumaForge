import type { ResolvedLook } from '@lumaforge/look-compiler'
import type {
  LookManifestIdentity,
  RenderManifest,
} from '@lumaforge/render-engine/manifest'
import { lookSourceSha256 } from '@lumaforge/render-engine/manifest'

import { LmfgError, toLmfgError } from '../protocol/errors'
import type { ReplayResult } from '../schemas/results'
import { workspacePaths } from '../workspace/paths'
import { contractInputFromLook, loadLookFile, resolveFileLook } from './look'
import { loadStoredLook } from './look-store'

export type ReplayLookSelection = {
  lut: ResolvedLook | null
  skippedLookSources: ReplayResult['skipped_look_sources']
}

/** Both the executable look and the source bytes must match before replay may use them. */
function matchRecordedLook(
  lut: ResolvedLook,
  recorded: LookManifestIdentity,
): ResolvedLook {
  if (lut.record.look_sha256 !== recorded.look_sha256) {
    throw new LmfgError('replay.mismatch', {
      message: 'The rebuilt look does not match the manifest look_sha256.',
      details: {
        stage: 'look',
        expected_sha256: recorded.look_sha256,
        actual_sha256: lut.record.look_sha256,
      },
    })
  }
  const expected = lookSourceSha256(recorded.source)
  const actual = lookSourceSha256(lut.record.provenance.source)
  if (actual !== expected) {
    throw new LmfgError('hash.mismatch', {
      message: 'Replay refused: same look, different source.',
      details: {
        reason: 'same-look-different-source',
        expected_sha256: expected,
        actual_sha256: actual,
      },
    })
  }
  // A cache filename is a locator. The replay retains the verified manifest origin.
  return {
    ...lut,
    record: {
      ...lut.record,
      provenance: { ...lut.record.provenance, source: recorded.source },
    },
  }
}

export async function resolveReplayLook(input: {
  manifest: RenderManifest
  lutPath?: string
  workspaceRoot: string
  cwd: string
}): Promise<ReplayLookSelection> {
  const skippedLookSources: ReplayLookSelection['skippedLookSources'] = []
  const recorded = input.manifest.look
  if (!recorded) return { lut: null, skippedLookSources }
  const loadFile = async (path: string) =>
    resolveFileLook(
      await loadLookFile(path, input.cwd, {
        recordedFormat:
          recorded.source.kind === 'file' ? recorded.source.format : undefined,
      }),
      contractInputFromLook(input.manifest.color_graph.descriptor.lut_profile!),
    )
  if (input.lutPath !== undefined) {
    return {
      lut: matchRecordedLook(await loadFile(input.lutPath), recorded),
      skippedLookSources,
    }
  }

  const fileHash = lookSourceSha256(recorded.source)
  const cache = workspacePaths.sourceCacheFile(input.workspaceRoot, fileHash)
  const candidates = [
    {
      location: 'cache',
      path: cache,
      absent: 'file.not_found',
      load: () => loadFile(cache),
    },
    {
      location: 'store',
      path: workspacePaths.lookSourceFile(
        input.workspaceRoot,
        recorded.look_sha256,
        recorded.source,
      ),
      absent: 'look.not_found',
      load: () => loadStoredLook(input.workspaceRoot, recorded.look_sha256),
    },
  ] as const
  let refusal: LmfgError | undefined
  for (const candidate of candidates) {
    try {
      return {
        lut: matchRecordedLook(await candidate.load(), recorded),
        skippedLookSources,
      }
    } catch (error) {
      if (
        !(error instanceof LmfgError) &&
        !(error instanceof Error && 'code' in error)
      )
        throw error
      const failure = toLmfgError(error)
      if (failure.code === candidate.absent) continue
      skippedLookSources.push({
        location: candidate.location,
        path: candidate.path,
        code: failure.code,
        message: failure.message,
        ...(failure.details && { details: failure.details }),
      })
      if (!refusal || failure.details?.reason === 'same-look-different-source')
        refusal = failure
    }
  }
  if (refusal) {
    throw new LmfgError(refusal.code, {
      message: refusal.message,
      retryable: refusal.retryable,
      suggestedNextActions: refusal.suggestedNextActions,
      details: { ...refusal.details, skipped_look_sources: skippedLookSources },
      cause: refusal,
    })
  }
  const name =
    recorded.source.kind === 'file'
      ? recorded.source.filename
      : recorded.source.entry_id
  throw new LmfgError('look.not_found', {
    message: `Recorded look ${name} is unavailable. Pass --lut <file> or fetch its source into the workspace.`,
    suggestedNextActions: [
      `lmfg look fetch --url <url> --sha256 ${fileHash} --allow-network`,
    ],
  })
}
