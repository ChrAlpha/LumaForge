import type { ResolvedLook } from '@lumaforge/look-compiler'
import type { RawRenderExposure } from '@lumaforge/luma-color-runtime'
import {
  exposureMultiplierFromEv,
  resolveLutHdrGainMapSupport,
} from '@lumaforge/luma-color-runtime'
import type {
  LumaRawExportCapability,
  LumaRawProbe,
  LumaRawProcessedWindow,
  LumaRawProcessedWindowRequest,
} from '@lumaforge/luma-raw-runtime'
import type { LumaRawNodeRuntime } from '@lumaforge/luma-raw-runtime/node'
import type {
  ExportGeometry,
  ExportStripPreparers,
  FullResolutionExportProgress,
  JpegRowSink,
} from '@lumaforge/render-engine/export'
import {
  assessProcessedExport,
  INVALID_EXPORT_GEOMETRY,
  planExportGeometry,
  runFullResolutionJpegExport,
} from '@lumaforge/render-engine/export'
import type {
  CapturedRenderGraph,
  ColorGraphDescriptor,
  PolicyChoice,
  RenderEnvironment,
  RenderManifest,
} from '@lumaforge/render-engine/manifest'
import { QUICK_PREVIEW_MAX_PIXELS } from '@lumaforge/render-engine/preview'

import type { CleanupFailure } from '../protocol/errors'
import {
  attemptCleanup,
  cleanupFailureFields,
  LmfgError,
  withCleanupFailures,
} from '../protocol/errors'
import type { LmfgRuntime } from '../runtime/node-runtime'
import { startRawWorker } from '../runtime/raw-worker'
import type { LoadedSource } from '../runtime/source-loader'
import type { StripWorker } from '../runtime/strip-worker'
import { startStripWorker } from '../runtime/strip-worker'
import { startLmfgWorker } from '../runtime/worker-client'
import type { RenderParams } from '../schemas/params'
import type { ExportResult, SessionRecord } from '../schemas/results'
import { writeJsonAtomic } from '../workspace/atomic-fs'
import { toFileUri, workspacePaths } from '../workspace/paths'
import type { SessionStore } from '../workspace/session-store'
import { resolveConcurrency } from './candidate-pool'
import {
  captureCliRenderGraph,
  exposureNeedsFrame,
  resolveExposure,
} from './color-graph'
import {
  createFileJpegRowSink,
  createMemoryJpegRowSink,
  createWorkerJpegRowSink,
} from './jpeg-file-sink'
import {
  buildRenderManifest,
  percentToQuality,
  toSourceIdentity,
} from './manifest'
import type { ResourceUsage } from './resource'
import { captureResourceUsage } from './resource'

const DEFAULT_EXPORT_STRIP_ROWS = 512
const EXPORT_SESSION_OPTIONS = { maxOutputPixels: QUICK_PREVIEW_MAX_PIXELS }
const FIRST_PIXEL: LumaRawProcessedWindowRequest = {
  outputRect: { x: 0, y: 0, width: 1, height: 1 },
  halo: { left: 0, top: 0, right: 0, bottom: 0 },
}

/** The RAW render exposure a verified manifest records, as the graph applies it. */
export function exposureFromManifest(
  manifest: RenderManifest,
): RawRenderExposure {
  const ev = manifest.render_params.raw_render_exposure_ev
  return {
    ev,
    multiplier: exposureMultiplierFromEv(ev),
    source: manifest.render_params.raw_render_exposure_source,
  }
}

/**
 * Refuses a source before any processed window is read, using the same
 * assessment the executor applies as its own final gate, so this early check
 * can never admit a capability the executor would refuse.
 */
function requireExportCapability(
  capability: LumaRawExportCapability,
): LumaRawExportCapability {
  const assessment = assessProcessedExport(capability)
  if (assessment.exportable) return capability
  const why = capability.reasons.length
    ? capability.reasons
    : assessment.reasons
  throw new LmfgError('source.export_unsupported', {
    message: `This RAW cannot be exported at full resolution (${why.join(', ')}).`,
    details: {
      reasons: capability.reasons,
      refusals: assessment.reasons,
      strategy: capability.strategy ?? null,
    },
    suggestedNextActions: ['lmfg inspect --session <id>'],
  })
}

/** HDR eligibility is known from the resolved LUT before RAW initialization. */
export function requireHdrRendition(lut: ResolvedLook | null): void {
  if (!lut) return
  const support = resolveLutHdrGainMapSupport(lut.look.contract)
  if (support.supported) return
  const messages = {
    'lut-display-output':
      'This LUT outputs an SDR display signal. Export without --hdr to render its SDR picture.',
    'lut-log-output-role':
      'This LUT outputs scene-referred log. Only the scene-creative role defines an HDR rendition for a log output.',
    'unsupported-pipeline': 'This color graph has no HDR rendition.',
  }
  throw new LmfgError('export.refused', {
    message: messages[support.reason],
    details: { stage: 'hdr', reason: support.reason },
    suggestedNextActions: ['lmfg render export without --hdr'],
  })
}

type Dimensions = { width: number; height: number }

/** The frames one full-resolution export reads and writes. */
export type ExportFrame = {
  /** The decoded source frame the processed windows are read from. */
  source: Dimensions
  /** The frame the JPEG delivers: the source, or the geometry's planned output. */
  output: Dimensions
}

/**
 * Plans the delivered frame with the engine's own geometry planner, which the
 * executor runs again before its first window, so a geometry refused here is
 * one the executor would refuse and a frame admitted here is the frame it
 * writes.
 */
function planExportFrame(
  capability: LumaRawExportCapability,
  geometry: ExportGeometry | undefined,
): ExportFrame {
  const source = { width: capability.width, height: capability.height }
  if (!geometry) return { source, output: source }
  try {
    const planned = planExportGeometry(geometry, source)
    return {
      source,
      output: { width: planned.outputWidth, height: planned.outputHeight },
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== INVALID_EXPORT_GEOMETRY)
      throw error
    throw new LmfgError('export.refused', {
      message: `The geometry cannot be exported from this ${source.width}x${source.height} source: it folds the frame or retains too little of it.`,
      details: { stage: 'geometry', source },
    })
  }
}

export type ExportRunInput = {
  runtime: LmfgRuntime
  source: LoadedSource
  params: RenderParams
  lut: ResolvedLook | null
  /** Pre-resolved exposure (from a candidate manifest) or `null` to resolve from the quick frame. */
  exposure: RawRenderExposure | null
  /** Replay uses the exact graph it verified before decode. */
  snapshot?: CapturedRenderGraph
  quality: number
  /** Final JPEG path; chunks stream into `<path>.tmp` and rename on success. */
  outputPath: string
  preferredRows?: number
  /** Geometry applied at full resolution before the color graph; absent exports the decoded frame. */
  geometry?: ExportGeometry
  /** Also write the ISO 21496-1 gain map to the graph's HDR rendition. */
  hdr?: boolean
  /** Checks the probed frames before any window is read; throwing refuses the export. */
  verifyFrame?: (frame: ExportFrame) => void
  signal?: AbortSignal
  onProgress?: (progress: FullResolutionExportProgress) => void
}

export type ExportRunResult = {
  path: string
  byteLength: number
  sha256: string
  /** Delivered frame; under a geometry this is its planned output, not the source. */
  width: number
  height: number
  /** Decoded source frame the export read from. */
  source: Dimensions
  descriptor: ColorGraphDescriptor
  exposure: RawRenderExposure
  /** The JPEG carries the HDR gain map. */
  hdrGainMap: boolean
  /**
   * The strip height and concurrency the export asked for. The engine may
   * clamp the strip height, and a retry after a resource failure runs
   * shorter strips one at a time.
   */
  policy: PolicyChoice
  strips: number
  timings: Record<string, number>
  resource: ResourceUsage
  /** Publish the validated JPEG at `path`. */
  commit: () => Promise<void>
  /** Drop the validated JPEG without publishing; rejects if it stays on disk. */
  discard: () => Promise<void>
  /**
   * Cleanup steps that failed for an attempt the engine abandoned and
   * retried; a listed `remove_temp_file` means that attempt's temp file may
   * remain. Callers report these with the result or beside a later failure.
   */
  cleanupFailures: readonly CleanupFailure[]
}

/**
 * The raw-render exposure an export resolves from its params. Automatic
 * exposure without a DNG baseline reads the quick frame of a session of its
 * own: a quick decode must never share the session used for processed-window
 * export (LibRaw state is not repeatable across the two paths). That decode
 * is timed as `exposure_ms`.
 */
async function resolveExportExposure(
  raw: LumaRawNodeRuntime,
  input: Pick<ExportRunInput, 'params' | 'source' | 'signal'>,
  baselineExposure: number | undefined,
  timings: Record<string, number>,
): Promise<RawRenderExposure> {
  if (!exposureNeedsFrame(input.params, baselineExposure)) {
    return resolveExposure(input.params, { baselineExposure, frame: null })
  }
  const start = performance.now()
  const exposureSession = await raw.openSession(
    input.source.input,
    { maxOutputPixels: QUICK_PREVIEW_MAX_PIXELS },
    input.signal,
  )
  try {
    const frame = await exposureSession.decodeQuick(undefined, input.signal)
    return resolveExposure(input.params, { baselineExposure, frame })
  } finally {
    exposureSession.dispose()
    timings.exposure_ms = performance.now() - start
  }
}

/** The session an export reads its source on, and how its strips are prepared. */
type ExportReader = {
  /** The source as the session reads it: metadata and DNG baseline exposure. */
  probe: LumaRawProbe
  /**
   * The source's export capability, probed as the session opens: awaited
   * beside the exposure, and dropped by an export that fails before then.
   */
  capability: Promise<LumaRawExportCapability>
  /** Strips prepared at once. */
  concurrency: number
  strips:
    | {
        readProcessedWindow: (
          request: LumaRawProcessedWindowRequest,
          signal?: AbortSignal,
        ) => Promise<LumaRawProcessedWindow>
        concurrency: number
      }
    | { stripPreparers: ExportStripPreparers }
  dispose: () => void
}

/**
 * Opens the session an export reads. With worker threads to spare (the
 * candidate rule: `auto` keeps a core free, caps at eight, and stays on one
 * thread on the low-memory profile), a RAW worker of the export's own opens
 * it and only reads windows there, so the RAW unpacks once, while as many
 * strip workers color whole strips with the engine's strip code, each
 * reading its windows from that session straight through a port of the RAW
 * worker; only the JPEG encode stays on this thread. Otherwise the session
 * reads every window, on the RAW worker when there is one, ahead of the
 * strip this thread colors.
 */
async function openExportReader(
  input: Pick<ExportRunInput, 'runtime' | 'source' | 'signal'>,
  raw: LumaRawNodeRuntime,
): Promise<ExportReader> {
  const { runtime, source, signal } = input
  const count = runtime.workers
    ? resolveConcurrency({
        requested: 'auto',
        memoryProfile: runtime.memoryProfile,
      })
    : 1
  if (!runtime.workers || count === 1) {
    const exportRaw = runtime.workers ? await runtime.workers.raw() : raw
    const session = await exportRaw.openSession(
      source.input,
      EXPORT_SESSION_OPTIONS,
      signal,
    )
    const capability = session.probeExportCapability(signal)
    capability.catch(() => undefined)
    return {
      probe: session.probe,
      capability,
      concurrency: 1,
      strips: {
        readProcessedWindow: session.readProcessedWindow,
        concurrency: 1,
      },
      dispose: () => session.dispose(),
    }
  }

  const { script } = runtime.workers
  const reader = startRawWorker({
    script,
    memoryProfile: runtime.memoryProfile,
  })
  const stripWorkers: StripWorker[] = []
  const dispose = () => {
    for (const worker of stripWorkers) worker.terminate()
    reader.terminate()
  }
  try {
    for (let started = 0; started < count; started += 1) {
      stripWorkers.push(startStripWorker(script))
    }
    // Probing unpacks the RAW, and so does a session's first window, for
    // every window after it. The capability is probed on a session of the
    // runtime's RAW worker, so the reading session never unpacks twice, and
    // one pixel read on it unpacks it meanwhile; a source the probe refuses
    // may fail that read, and the probe says why.
    const capability = runtime.workers.probeExportCapability(
      source.input,
      EXPORT_SESSION_OPTIONS,
      signal,
    )
    capability.catch(() => undefined)
    const session = await reader.runtime.openSession(
      source.input,
      EXPORT_SESSION_OPTIONS,
      signal,
    )
    session.readProcessedWindow(FIRST_PIXEL).catch(() => undefined)
    let next = 0
    return {
      probe: session.probe,
      capability,
      concurrency: count,
      strips: {
        stripPreparers: {
          count,
          // An attempt makes at most `count` preparers in a row, so each
          // lands on a worker of its own.
          create: (plan, stripSignal) => {
            const k = next % count
            next += 1
            return stripWorkers[k].prepareStrips(
              plan,
              { port: reader.connect(), sessionId: session.sessionId },
              stripSignal,
            )
          },
        },
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}

/**
 * The sink a gain-map export encodes its gain map through: a worker thread of
 * its own when there are worker threads, where it encodes beside the primary
 * this thread encodes, and this thread otherwise.
 */
function startGainMapSink(runtime: LmfgRuntime): {
  sink: JpegRowSink
  dispose: () => void
} {
  if (!runtime.workers) {
    return { sink: createMemoryJpegRowSink(), dispose: () => undefined }
  }
  const worker = startLmfgWorker(runtime.workers.script)
  return {
    sink: createWorkerJpegRowSink(worker),
    dispose: () => void worker.terminate(),
  }
}

export async function runFullResolutionExport(
  input: ExportRunInput,
): Promise<ExportRunResult> {
  const timings: Record<string, number> = {}
  const total = performance.now()
  const hdrGainMap = input.hdr === true
  if (hdrGainMap) requireHdrRendition(input.lut)
  const raw = await input.runtime.raw()
  const reader = await openExportReader(input, raw)
  let gainMapSink: ReturnType<typeof startGainMapSink> | null = null
  try {
    if (hdrGainMap) gainMapSink = startGainMapSink(input.runtime)
    // The capability is probed while the exposure resolves; on RAW workers
    // the two run at once. An exposure failure is reported first.
    const [resolved, probed] = await Promise.allSettled([
      input.exposure ??
        resolveExportExposure(
          raw,
          input,
          reader.probe.baselineExposure,
          timings,
        ),
      reader.capability,
    ])
    if (resolved.status === 'rejected') throw resolved.reason
    if (probed.status === 'rejected') throw probed.reason
    const exposure = resolved.value
    const capability = requireExportCapability(probed.value)
    const frame = planExportFrame(capability, input.geometry)
    input.verifyFrame?.(frame)
    const { graph, descriptor } =
      input.snapshot ?? captureCliRenderGraph(input.params, input.lut, exposure)

    const policy: PolicyChoice = {
      kind: 'export-full',
      row_slice: input.preferredRows ?? DEFAULT_EXPORT_STRIP_ROWS,
      concurrency: reader.concurrency,
    }
    let strips = 0
    const exportStart = performance.now()
    const sink = createFileJpegRowSink({
      path: input.outputPath,
      metadata: reader.probe,
      gainMap: hdrGainMap,
    })
    try {
      await runFullResolutionJpegExport({
        capability,
        graph,
        ...reader.strips,
        quality: percentToQuality(input.quality),
        preferredRows: policy.row_slice,
        ...(input.geometry ? { geometry: input.geometry } : {}),
        ...(gainMapSink ? { hdrGainMap: { sink: gainMapSink.sink } } : {}),
        jpegSink: sink,
        signal: input.signal,
        onProgress: (progress) => {
          strips = progress.totalStrips
          input.onProgress?.(progress)
        },
      })
      timings.export_ms = performance.now() - exportStart
      const streamed = sink.result()
      if (!streamed) {
        throw new LmfgError('export.refused', {
          message: 'The export finished without publishing a JPEG file.',
        })
      }
      timings.total_ms = performance.now() - total
      return {
        path: streamed.path,
        byteLength: streamed.byteLength,
        sha256: streamed.sha256,
        commit: streamed.commit,
        discard: streamed.discard,
        cleanupFailures: [...sink.cleanupFailures()],
        width: frame.output.width,
        height: frame.output.height,
        source: frame.source,
        descriptor,
        exposure,
        hdrGainMap,
        policy,
        strips,
        timings,
        resource: captureResourceUsage(),
      }
    } catch (error) {
      // A rejected export drops its encoded temp file; the export's own
      // failure stays primary and every cleanup that failed is listed with it.
      const failures: CleanupFailure[] = [...sink.cleanupFailures()]
      const streamed = sink.result()
      if (streamed) {
        await attemptCleanup(failures, 'remove_temp_file', streamed.discard)
      }
      throw withCleanupFailures(error, failures)
    }
  } finally {
    reader.dispose()
    gainMapSink?.dispose()
  }
}

export type ExportPublishInput = Omit<
  ExportRunInput,
  'geometry' | 'verifyFrame' | 'snapshot'
> & {
  store: SessionStore
  record: SessionRecord
  environment: RenderEnvironment
  /** Artifact base name under `exports/`. */
  name: string
  /** The candidate manifest the export chains to, if any. */
  parentManifestSha256: string | null
}

/**
 * Runs a full-resolution export and publishes the JPEG and its manifest under
 * `exports/<name>`. A failed publish keeps the cleanup failures of an attempt
 * the engine abandoned beside it.
 */
export async function publishExport(
  input: ExportPublishInput,
): Promise<ExportResult> {
  const { record, source, lut } = input
  const result = await runFullResolutionExport(input)
  const manifestPath = workspacePaths.exportManifestFile(
    input.store.root,
    record.id,
    input.name,
  )
  const manifest = buildRenderManifest({
    kind: 'export',
    source: toSourceIdentity(source, result.source),
    lookSource: lut?.record.provenance.source ?? null,
    descriptor: result.descriptor,
    params: input.params,
    exposure: result.exposure,
    policy: result.policy,
    environment: input.environment,
    output: {
      width: result.width,
      height: result.height,
      quality: input.quality,
      filename: `${input.name}.jpg`,
      sha256: result.sha256,
      hdrGainMap: result.hdrGainMap,
    },
    parentManifestSha256: input.parentManifestSha256,
  })
  try {
    await result.commit()
    await writeJsonAtomic(manifestPath, manifest)
    await input.store.allocate(record.id, 'exports')
  } catch (error) {
    throw withCleanupFailures(error, result.cleanupFailures)
  }
  return {
    session_id: record.id,
    output: {
      uri: toFileUri(input.outputPath),
      path: input.outputPath,
      width: result.width,
      height: result.height,
      byte_size: result.byteLength,
      sha256: result.sha256,
      quality: input.quality,
    },
    manifest_uri: toFileUri(manifestPath),
    manifest_sha256: manifest.manifest_sha256,
    parent_manifest_sha256: input.parentManifestSha256,
    color_graph_fingerprint: manifest.color_graph.fingerprint,
    raw_render_exposure: result.exposure,
    hdr_gain_map: result.hdrGainMap,
    strips: result.strips,
    resource: result.resource,
    timings_ms: result.timings,
    ...cleanupFailureFields(result.cleanupFailures),
  }
}
