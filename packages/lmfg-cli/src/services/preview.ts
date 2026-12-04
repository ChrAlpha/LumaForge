import type { ResolvedLook } from '@lumaforge/look-compiler'
import type {
  RawRenderExposure,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import type {
  LumaRawDecodeSession,
  LumaRawExportCapability,
  LumaRawQuickOptions,
} from '@lumaforge/luma-raw-runtime'
import type {
  CapturedRenderGraph,
  ColorGraphDescriptor,
  RenderEnvironment,
} from '@lumaforge/render-engine/manifest'
import {
  BOUNDED_HQ_PREVIEW_MAX_PIXELS,
  QUICK_PREVIEW_MAX_PIXELS,
} from '@lumaforge/render-engine/preview'

import type { LmfgRuntime } from '../runtime/node-runtime'
import type { LoadedSource } from '../runtime/source-loader'
import type { RenderParams } from '../schemas/params'
import type { PreviewResult, SessionRecord } from '../schemas/results'
import { writeFileAtomic, writeJsonAtomic } from '../workspace/atomic-fs'
import { formatPreviewId } from '../workspace/ids'
import { toFileUri, workspacePaths } from '../workspace/paths'
import type { SessionStore } from '../workspace/session-store'
import type { CandidatePool } from './candidate-pool'
import {
  PREVIEW_ROW_SLICE,
  resolveConcurrency,
  startCandidatePool,
} from './candidate-pool'
import {
  captureCliRenderGraph,
  exposureNeedsFrame,
  resolveExposure,
} from './color-graph'
import { decodedDimensions } from './inspect'
import {
  buildRenderManifest,
  percentToQuality,
  toSourceIdentity,
} from './manifest'

export type DecodedFrame = {
  data: Uint16Array
  width: number
  height: number
  sourceDimensions: { width: number; height: number }
  decode: 'quick' | 'bounded-hq'
}

export function clampMaxPixels(maxPixels: number | undefined): number {
  if (!maxPixels || !Number.isFinite(maxPixels) || maxPixels <= 0)
    return QUICK_PREVIEW_MAX_PIXELS
  return Math.min(Math.floor(maxPixels), BOUNDED_HQ_PREVIEW_MAX_PIXELS)
}

/**
 * Starts probing the source's export capability, which names its decoded
 * dimensions, on the RAW worker: sent before this thread opens its own
 * session, it runs while that session decodes. Null without a RAW worker.
 */
export function startCapabilityProbe(
  runtime: LmfgRuntime,
  source: LoadedSource,
  options: LumaRawQuickOptions,
  signal?: AbortSignal,
): Promise<LumaRawExportCapability> | null {
  const probing =
    runtime.workers?.probeExportCapability(source.input, options, signal) ??
    null
  // Awaited by the decode; a render that fails before it drops the probe.
  probing?.catch(() => undefined)
  return probing
}

/**
 * Decodes the frame a render reads on `session`, beside the capability
 * `startCapabilityProbe` started, or the capability probed on `session`
 * first without one. A failed probe is reported before a failed decode.
 */
export async function decodeFrame(input: {
  session: LumaRawDecodeSession
  capability: Promise<LumaRawExportCapability> | null
  maxPixels: number
  signal?: AbortSignal
}): Promise<DecodedFrame> {
  const { session, maxPixels, signal } = input
  const capability =
    input.capability ??
    Promise.resolve(await session.probeExportCapability(signal))
  const decode = maxPixels <= QUICK_PREVIEW_MAX_PIXELS ? 'quick' : 'bounded-hq'
  const options = { maxOutputPixels: maxPixels }
  const decoding =
    decode === 'quick'
      ? session.decodeQuick(options, signal)
      : session.decodeBoundedHq(options, signal)
  const [probed, frame] = await Promise.allSettled([capability, decoding])
  if (probed.status === 'rejected') throw probed.reason
  if (frame.status === 'rejected') throw frame.reason
  return {
    data: frame.value.data,
    width: frame.value.width,
    height: frame.value.height,
    sourceDimensions: decodedDimensions(probed.value, session.probe),
    decode,
  }
}

/**
 * Resolves the raw-render exposure for params rendered from one session.
 *
 * Automatic exposure is measured on the standard quick frame
 * (`QUICK_PREVIEW_MAX_PIXELS`), the frame export measures on, so one source
 * resolves one auto EV whatever the output size or candidate. The frame is
 * decoded on the session at most once, and not at all when the rendered frame
 * already is the standard quick frame, when the params pin an explicit EV
 * (zero included), or when the source carries a DNG baseline exposure.
 * The extra decode is timed as `exposure_ms`.
 */
export function createExposureResolver(input: {
  session: LumaRawDecodeSession
  frame: DecodedFrame
  maxPixels: number
  timings: Record<string, number>
  signal?: AbortSignal
}): (params: RenderParams) => Promise<RawRenderExposure> {
  const baselineExposure = input.session.probe.baselineExposure
  let auto: Promise<RawRenderExposure> | null = null
  const measureAuto = async (params: RenderParams) => {
    if (
      input.frame.decode === 'quick' &&
      input.maxPixels === QUICK_PREVIEW_MAX_PIXELS
    ) {
      return resolveExposure(params, { baselineExposure, frame: input.frame })
    }
    const start = performance.now()
    const frame = await input.session.decodeQuick(
      { maxOutputPixels: QUICK_PREVIEW_MAX_PIXELS },
      input.signal,
    )
    input.timings.exposure_ms = performance.now() - start
    return resolveExposure(params, { baselineExposure, frame })
  }
  return async (params) => {
    if (!exposureNeedsFrame(params, baselineExposure)) {
      return resolveExposure(params, { baselineExposure, frame: null })
    }
    auto ??= measureAuto(params)
    return auto
  }
}

export type RenderedFrame = {
  jpeg: Uint8Array
  sha256: string
  timings: { render_ms: number; encode_ms: number }
}

/** Renders and encodes one frame on the pool. */
async function renderFrameToJpeg(input: {
  pool: CandidatePool
  frame: Pick<DecodedFrame, 'data' | 'width' | 'height'>
  graph: SupportedExportColorGraphDescriptor
  quality: number
  signal?: AbortSignal
}): Promise<RenderedFrame> {
  const outputs = input.pool.render({
    frame: input.frame,
    tasks: [{ graph: input.graph, quality: input.quality }],
    tile: null,
    signal: input.signal,
  })
  let rendered: RenderedFrame | null = null
  for await (const { jpeg, sha256, timings } of outputs) {
    rendered = { jpeg, sha256, timings }
  }
  return rendered!
}

export type PreviewRenderInput = {
  runtime: LmfgRuntime
  source: LoadedSource
  params: RenderParams
  lut: ResolvedLook | null
  maxPixels: number
  quality: number
  /**
   * Pre-resolved exposure (replays); resolved from params and the standard
   * quick frame when omitted.
   */
  exposure?: RawRenderExposure
  /** Replay uses the exact graph it verified before decode. */
  snapshot?: CapturedRenderGraph
  signal?: AbortSignal
}

export type PreviewRenderResult = {
  frame: DecodedFrame
  exposure: RawRenderExposure
  descriptor: ColorGraphDescriptor
  rendered: RenderedFrame
  /** Worker threads the frame rendered on (1 on this thread). */
  concurrency: number
  timings: Record<string, number>
}

export async function renderPreview(
  input: PreviewRenderInput,
): Promise<PreviewRenderResult> {
  const timings: Record<string, number> = {}
  const total = performance.now()
  const pool = startCandidatePool({
    runtime: input.runtime,
    concurrency: resolveConcurrency({
      requested: 'auto',
      memoryProfile: input.runtime.memoryProfile,
    }),
  })
  try {
    const maxPixels = clampMaxPixels(input.maxPixels)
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
      const exposure =
        input.exposure ??
        (await createExposureResolver({
          session,
          frame,
          maxPixels,
          timings,
          signal: input.signal,
        })(input.params))
      const { graph, descriptor } =
        input.snapshot ??
        captureCliRenderGraph(input.params, input.lut, exposure)
      const rendered = await renderFrameToJpeg({
        pool,
        frame,
        graph,
        quality: input.quality,
        signal: input.signal,
      })
      timings.render_ms = rendered.timings.render_ms
      timings.encode_ms = rendered.timings.encode_ms
      timings.total_ms = performance.now() - total
      return {
        frame,
        exposure,
        descriptor,
        rendered,
        concurrency: pool.concurrency,
        timings,
      }
    } finally {
      session.dispose()
    }
  } finally {
    await pool.close()
  }
}

export type PreviewPublishInput = Omit<
  PreviewRenderInput,
  'exposure' | 'quality' | 'snapshot'
> & {
  store: SessionStore
  record: SessionRecord
  environment: RenderEnvironment
  /** JPEG quality as an integer percentage. */
  quality: number
}

/**
 * Renders one preview and publishes the JPEG and its manifest into the
 * session under the next preview id.
 */
export async function publishPreview(
  input: PreviewPublishInput,
): Promise<PreviewResult> {
  const { record, source, lut, params } = input
  const result = await renderPreview({
    runtime: input.runtime,
    source,
    params,
    lut,
    maxPixels: input.maxPixels,
    quality: percentToQuality(input.quality),
    signal: input.signal,
  })
  const previewId = formatPreviewId(
    await input.store.allocate(record.id, 'previews'),
  )
  const root = input.store.root
  const outputPath = workspacePaths.previewFile(root, record.id, previewId)
  const manifestPath = workspacePaths.previewManifestFile(
    root,
    record.id,
    previewId,
  )
  const manifest = buildRenderManifest({
    kind: 'preview',
    source: toSourceIdentity(source, result.frame.sourceDimensions),
    lookSource: lut?.record.provenance.source ?? null,
    descriptor: result.descriptor,
    params,
    exposure: result.exposure,
    policy: {
      kind:
        result.frame.decode === 'quick'
          ? 'preview-quick'
          : 'preview-bounded-hq',
      row_slice: PREVIEW_ROW_SLICE,
      concurrency: result.concurrency,
      max_pixels: input.maxPixels,
    },
    environment: input.environment,
    output: {
      width: result.frame.width,
      height: result.frame.height,
      quality: input.quality,
      filename: `${previewId}.jpg`,
      sha256: result.rendered.sha256,
    },
    parentManifestSha256: null,
  })
  await writeFileAtomic(outputPath, result.rendered.jpeg)
  await writeJsonAtomic(manifestPath, manifest)
  return {
    session_id: record.id,
    preview_id: previewId,
    output: {
      uri: toFileUri(outputPath),
      path: outputPath,
      width: result.frame.width,
      height: result.frame.height,
      byte_size: result.rendered.jpeg.byteLength,
      sha256: result.rendered.sha256,
      quality: input.quality,
    },
    manifest_uri: toFileUri(manifestPath),
    manifest_sha256: manifest.manifest_sha256,
    decode: result.frame.decode,
    raw_render_exposure: result.exposure,
    color_graph_fingerprint: manifest.color_graph.fingerprint,
    timings_ms: result.timings,
  }
}
