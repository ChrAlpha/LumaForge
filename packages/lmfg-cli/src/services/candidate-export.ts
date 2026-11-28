import { resolve } from 'node:path'

import type { RenderManifest } from '@lumaforge/render-engine/manifest'

import { LmfgError, toLmfgError } from '../protocol/errors'
import type { LoadedSource } from '../runtime/source-loader'
import { parseRenderParams } from '../schemas/params'
import { readJsonOrNull } from '../workspace/atomic-fs'
import type { ReplayPlan } from './replay'
import { prepareReplay } from './replay'

export async function prepareCandidateExport(input: {
  manifest: RenderManifest
  source: LoadedSource
  candidateParamsPath: string
  workspaceRoot: string
  cwd: string
}): Promise<ReplayPlan> {
  try {
    if (input.manifest.kind !== 'candidate') {
      throw new LmfgError('manifest.invalid', {
        message:
          'The selected candidate does not contain a candidate manifest.',
      })
    }
    // The sidecar is only a file locator; the manifest owns every render value.
    const sidecar = input.manifest.look
      ? await readJsonOrNull<unknown>(input.candidateParamsPath)
      : null
    const ref = sidecar ? parseRenderParams(sidecar).look : null
    return await prepareReplay({
      manifest: input.manifest,
      source: input.source,
      lutPath: ref && 'path' in ref ? resolve(input.cwd, ref.path) : undefined,
      workspaceRoot: input.workspaceRoot,
      cwd: input.cwd,
    })
  } catch (error) {
    const failure = toLmfgError(error)
    throw new LmfgError('export.refused', {
      message: `Candidate export refused: ${failure.message}`,
      details: failure.details,
      suggestedNextActions: failure.suggestedNextActions,
      cause: error,
    })
  }
}
