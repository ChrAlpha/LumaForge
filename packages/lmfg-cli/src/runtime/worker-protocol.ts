import type { MessagePort } from 'node:worker_threads'

import type { SupportedExportColorGraphDescriptor } from '@lumaforge/luma-color-runtime'
import type {
  LumaRawDecodeSession,
  LumaRawErrorCode,
  LumaRawExportCapability,
  LumaRawProcessedWindow,
  LumaRawProcessedWindowRequest,
  LumaRawQuickOptions,
  LumaRawRuntimeInfo,
  LumaRawSessionInfo,
  LumaRawWindowRect,
} from '@lumaforge/luma-raw-runtime'
import { LumaRawRuntimeError } from '@lumaforge/luma-raw-runtime'
import type {
  ExportStripPlan,
  PreparedExportStrip,
} from '@lumaforge/render-engine/export'

import type { Metrics } from '../schemas/results'
import type { MemoryProfile } from './versions'

/** A decoded RGB16 frame in shared memory, read by every render worker. */
export type SharedFrame = {
  buffer: SharedArrayBuffer
  width: number
  height: number
}

export type TileSize = { width: number; height: number }

export type TileImage = TileSize & { rgba: Uint8ClampedArray }

/** What a candidate render reports beside its JPEG for metrics and sheets. */
export type CandidateSummary = { metrics: Metrics; tile: TileImage }

/** The session methods a worker-hosted RAW session forwards. */
export type RawSessionMethod = Exclude<
  {
    [K in keyof LumaRawDecodeSession]: LumaRawDecodeSession[K] extends (
      ...args: never[]
    ) => Promise<unknown>
      ? K
      : never
  }[keyof LumaRawDecodeSession],
  undefined
>

/** A session of a RAW worker, read through a port that worker serves. */
export type StripReader = { port: MessagePort; sessionId: string }

/** A source a RAW worker opens a session on. */
type RawSourceJob = {
  memoryProfile: MemoryProfile
  data: Uint8Array
  name?: string
  size?: number
  options: LumaRawQuickOptions
}

export type WorkerJob =
  | {
      /** Render rows `start` to `end` of a frame into its shared RGBA. */
      kind: 'band'
      frame: SharedFrame
      graph: SupportedExportColorGraphDescriptor
      start: number
      end: number
      rgba: SharedArrayBuffer
    }
  | {
      /** Encode a rendered frame, and summarize it when a tile is asked for. */
      kind: 'finish'
      rgba: SharedArrayBuffer
      width: number
      height: number
      quality: number
      tile: TileSize | null
    }
  | { kind: 'raw.init'; memoryProfile: MemoryProfile }
  | ({ kind: 'raw.open' } & RawSourceJob)
  | ({ kind: 'raw.probe' } & RawSourceJob)
  | {
      kind: 'raw.call'
      sessionId: string
      method: RawSessionMethod
      args: unknown[]
    }
  | { kind: 'raw.close'; sessionId: string }
  | {
      /**
       * Read a processed window of a session for export strip `strip`.
       * Waiting window reads run in strip order, the order the export
       * encodes the strips in, whichever thread asked first.
       */
      kind: 'raw.window'
      sessionId: string
      request: LumaRawProcessedWindowRequest
      strip: number
    }
  | {
      /** Run the jobs another thread sends through `port`, as the parent's. */
      kind: 'serve'
      port: MessagePort
    }
  | {
      /**
       * Prepare an export attempt's strips from `plan`, reading their
       * windows from a session of the RAW worker serving `reader.port`.
       */
      kind: 'strips.plan'
      plan: ExportStripPlan
      reader: StripReader
    }
  | {
      /** Read and color the strip at `output` under the latest plan. */
      kind: 'strips.prepare'
      output: LumaRawWindowRect
      index: number
    }
  | {
      /** Open a JPEG session, which encodes the rows sent to it. */
      kind: 'jpeg.open'
      width: number
      height: number
      quality: number
    }
  | { kind: 'jpeg.rows'; session: number; rows: Uint8Array; rowCount: number }
  | { kind: 'jpeg.close'; session: number }
  | { kind: 'jpeg.abort'; session: number }

export type FinishedFrame = {
  jpeg: Uint8Array
  sha256: string
  summary: CandidateSummary | null
  encode_ms: number
}

export type WorkerResults = {
  band: null
  finish: FinishedFrame
  'raw.init': LumaRawRuntimeInfo
  'raw.open': LumaRawSessionInfo
  'raw.probe': LumaRawExportCapability
  'raw.call': unknown
  'raw.close': null
  'raw.window': LumaRawProcessedWindow
  serve: null
  'strips.plan': null
  'strips.prepare': PreparedExportStrip
  'jpeg.open': number
  'jpeg.rows': null
  'jpeg.close': Uint8Array
  'jpeg.abort': null
}

export type WorkerJobKind = WorkerJob['kind']

export type WorkerRequest = { id: number; job: WorkerJob }

type SerializedError = {
  name: string
  message: string
  stack?: string
  /** Set for a `LumaRawRuntimeError`, which is rebuilt with its code. */
  rawCode?: LumaRawErrorCode
}

export type WorkerReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: SerializedError }

export function serializeError(error: unknown): SerializedError {
  if (!(error instanceof Error)) {
    return { name: 'Error', message: String(error) }
  }
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    ...(error instanceof LumaRawRuntimeError && { rawCode: error.code }),
  }
}

/** The error a job threw, as the class the CLI maps it by. */
export function deserializeError(error: SerializedError): Error {
  const rebuilt = error.rawCode
    ? new LumaRawRuntimeError(error.rawCode, error.message)
    : new Error(error.message)
  rebuilt.name = error.name
  if (error.stack) rebuilt.stack = error.stack
  return rebuilt
}
