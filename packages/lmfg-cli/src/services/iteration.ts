import type { ResolvedLook } from '@lumaforge/look-compiler'
import type { RawRenderExposure } from '@lumaforge/luma-color-runtime'
import type { RenderEnvironment } from '@lumaforge/render-engine/manifest'
import { describeColorGraph } from '@lumaforge/render-engine/manifest'
import { QUICK_PREVIEW_MAX_PIXELS } from '@lumaforge/render-engine/preview'

import type { Output } from '../protocol/output'
import type { LmfgRuntime } from '../runtime/node-runtime'
import type { LoadedSource } from '../runtime/source-loader'
import type { ContactSheetOptions, NormalizedPlan } from '../schemas/plan'
import type {
  CandidateSummary,
  IterationResult,
  SessionRecord,
} from '../schemas/results'
import { formatIterationId } from '../workspace/ids'
import type { IterationStore } from '../workspace/iteration-store'
import { toFileUri } from '../workspace/paths'
import type { SessionStore } from '../workspace/session-store'
import type { ConcurrencyRequest } from './candidate-pool'
import {
  PREVIEW_ROW_SLICE,
  resolveConcurrency,
  startCandidatePool,
} from './candidate-pool'
import { buildColorGraph, requireRenderLook } from './color-graph'
import type { SheetTile } from './contact-sheet'
import { fitTileSize, writeIterationContactSheet } from './contact-sheet'
import { resolveLookReference } from './look-store'
import {
  buildRenderManifest,
  percentToQuality,
  toSourceIdentity,
} from './manifest'
import {
  clampMaxPixels,
  createExposureResolver,
  decodeFrame,
  startCapabilityProbe,
} from './preview'
import { captureResourceUsage } from './resource'

export type IterationRunInput = {
  runtime: LmfgRuntime
  source: LoadedSource
  record: SessionRecord
  store: SessionStore
  iterationStore: IterationStore
  environment: RenderEnvironment
  output: Output
  cwd: string
  signal?: AbortSignal
  plan: NormalizedPlan
  options: {
    maxPixels: number
    quality: number
    contactSheet: boolean
    sheetOptions: ContactSheetOptions | null
    concurrency: ConcurrencyRequest
  }
}

const DEFAULT_TILE_WIDTH = 320
const DEFAULT_GAP = 4

export async function runIteration(
  input: IterationRunInput,
): Promise<IterationResult> {
  const timings: Record<string, number> = {}
  const total = performance.now()
  const { plan, record, output } = input

  // Fail closed before touching the RAW: every candidate LUT contract must resolve.
  const lutCache = new Map<string, ResolvedLook | null>()
  const luts: Array<ResolvedLook | null> = []
  for (const candidate of plan.candidates) {
    const key = candidate.params.look
      ? JSON.stringify(candidate.params.look)
      : 'none'
    if (!lutCache.has(key)) {
      lutCache.set(
        key,
        await resolveLookReference(
          candidate.params.look,
          input.cwd,
          input.store.root,
        ),
      )
    }
    luts.push(lutCache.get(key) ?? null)
  }

  const sheetOptions = input.options.contactSheet
    ? {
        cols:
          input.options.sheetOptions?.cols ??
          Math.ceil(Math.sqrt(plan.candidates.length)),
        tile_width:
          input.options.sheetOptions?.tile_width ?? DEFAULT_TILE_WIDTH,
        gap: input.options.sheetOptions?.gap ?? DEFAULT_GAP,
      }
    : null
  const iterationId = formatIterationId(
    await input.store.allocate(record.id, 'iterations'),
  )
  const iterationDir = await input.iterationStore.create({
    schema: 'lmfg.iteration.v1',
    id: iterationId,
    session_id: record.id,
    created_at: new Date().toISOString(),
    kind: plan.kind,
    base: plan.base,
    candidates: plan.candidates.map((candidate) => ({
      id: candidate.id,
      tag: candidate.tag,
      params: candidate.params,
    })),
    options: {
      max_pixels: input.options.maxPixels,
      quality: input.options.quality,
      contact_sheet: sheetOptions,
    },
  })

  const emit = async (event: Record<string, unknown> & { event: string }) => {
    output.event(event)
    await input.iterationStore.appendEvent(iterationId, event)
  }
  await emit({
    event: 'started',
    command: `render.${plan.kind}`,
    session_id: record.id,
    iteration_id: iterationId,
    total: plan.candidates.length,
  })

  // The workers load while the frame decodes.
  const pool = startCandidatePool({
    runtime: input.runtime,
    concurrency: resolveConcurrency({
      requested: input.options.concurrency,
      memoryProfile: input.runtime.memoryProfile,
    }),
  })
  try {
    const maxPixels = clampMaxPixels(input.options.maxPixels)
    const options = {
      maxOutputPixels: Math.min(maxPixels, QUICK_PREVIEW_MAX_PIXELS),
    }
    const capability = startCapabilityProbe(
      input.runtime,
      input.source,
      options,
      input.signal,
    )
    const raw = await input.runtime.raw()
    const session = await raw.openSession(
      input.source.input,
      options,
      input.signal,
    )
    try {
      const decodeStart = performance.now()
      const frame = await decodeFrame({
        session,
        capability,
        maxPixels,
        signal: input.signal,
      })
      timings.decode_ms = performance.now() - decodeStart
      const sourceIdentity = toSourceIdentity(
        input.source,
        frame.sourceDimensions,
      )

      const resolveExposure = createExposureResolver({
        session,
        frame,
        maxPixels,
        timings,
        signal: input.signal,
      })
      const exposures: RawRenderExposure[] = []
      for (const candidate of plan.candidates)
        exposures.push(await resolveExposure(candidate.params))
      // The iteration owns its freshly loaded LUTs. Its candidates can share those
      // samples while retaining the descriptor of each graph before starting the pool.
      const renderParams = plan.candidates.map((candidate, index) => {
        const lut = luts[index]
        const graph = buildColorGraph(
          candidate.params,
          lut?.look ?? null,
          exposures[index],
        )
        const descriptor = describeColorGraph(graph)
        requireRenderLook(descriptor, lut)
        return {
          graph,
          descriptor,
          quality: percentToQuality(input.options.quality),
        }
      })

      const tileSize = fitTileSize(
        frame.width,
        frame.height,
        sheetOptions?.tile_width ?? DEFAULT_TILE_WIDTH,
      )
      const tiles: SheetTile[] = []
      const summaries: CandidateSummary[] = []
      const renderStart = performance.now()
      const results = pool.render({
        frame,
        tasks: renderParams,
        tile: tileSize,
        signal: input.signal,
      })
      for await (const result of results) {
        const candidate = plan.candidates[result.index]
        const bytes = result.jpeg
        const { sha256 } = result
        const { metrics } = result.summary
        const tile: SheetTile = { id: candidate.id, ...result.summary.tile }
        tiles[result.index] = tile
        const manifest = buildRenderManifest({
          kind: 'candidate',
          source: sourceIdentity,
          lookSource: luts[result.index]?.record.provenance.source ?? null,
          descriptor: renderParams[result.index].descriptor,
          params: candidate.params,
          exposure: exposures[result.index],
          policy: {
            kind: 'candidate',
            row_slice: PREVIEW_ROW_SLICE,
            concurrency: pool.concurrency,
            max_pixels: maxPixels,
          },
          environment: input.environment,
          output: {
            width: result.width,
            height: result.height,
            quality: input.options.quality,
            filename: 'preview.jpg',
            sha256,
          },
          parentManifestSha256: null,
        })
        const paths = await input.iterationStore.writeCandidate(
          iterationId,
          candidate.id,
          {
            previewJpeg: bytes,
            manifest,
            metrics,
            tile,
            params: candidate.params,
          },
        )
        const summary: CandidateSummary = {
          id: candidate.id,
          index: result.index,
          tag: candidate.tag,
          preview_uri: toFileUri(paths.preview),
          manifest_uri: toFileUri(paths.manifest),
          manifest_sha256: manifest.manifest_sha256,
          metrics_uri: toFileUri(paths.metrics),
          width: result.width,
          height: result.height,
          byte_size: bytes.byteLength,
          sha256,
        }
        summaries[result.index] = summary
        await emit({
          event: 'candidate.ready',
          candidate_id: candidate.id,
          index: result.index + 1,
          total: plan.candidates.length,
          preview_uri: summary.preview_uri,
          manifest_sha256: manifest.manifest_sha256,
        })
      }
      timings.render_ms = performance.now() - renderStart

      let contactSheet: IterationResult['contact_sheet'] = null
      if (sheetOptions) {
        const sheetStart = performance.now()
        ;({ summary: contactSheet } = await writeIterationContactSheet({
          jpegRuntime: await input.runtime.jpeg(),
          iterationStore: input.iterationStore,
          iterationId,
          tiles,
          cols: sheetOptions.cols,
          gap: sheetOptions.gap,
        }))
        timings.contact_sheet_ms = performance.now() - sheetStart
        await emit({
          event: 'artifact.ready',
          role: 'contact-sheet',
          uri: contactSheet.uri,
          map_uri: contactSheet.map_uri,
        })
      }

      timings.total_ms = performance.now() - total
      await emit({
        event: 'iteration.completed',
        iteration_id: iterationId,
        candidate_count: summaries.length,
      })
      return {
        session_id: record.id,
        iteration_id: iterationId,
        iteration_dir: iterationDir,
        kind: plan.kind,
        candidate_count: summaries.length,
        candidates: summaries,
        contact_sheet: contactSheet,
        decode: frame.decode,
        raw_render_exposure: exposures[0],
        concurrency: pool.concurrency,
        timings_ms: timings,
        resource: captureResourceUsage(),
      }
    } finally {
      session.dispose()
    }
  } finally {
    await pool.close()
  }
}
