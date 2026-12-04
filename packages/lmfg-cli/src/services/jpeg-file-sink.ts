import { basename } from 'node:path'

import type { LumaJpegNodeRuntime } from '@lumaforge/luma-jpeg-runtime/node'
import { createLumaJpegRuntimeForNode } from '@lumaforge/luma-jpeg-runtime/node'
import type {
  BytesOutputResult,
  JpegExportMetadata,
  JpegRowSink,
  JpegRowSinkSession,
} from '@lumaforge/render-engine/export'
import { createBytesOutputResult } from '@lumaforge/render-engine/export'

import type { CleanupFailure } from '../protocol/errors'
import {
  attemptCleanup,
  cleanupFailuresOf,
  withCleanupFailures,
} from '../protocol/errors'
import type { LmfgWorker } from '../runtime/worker-client'
import type { StreamedJpegFile } from './jpeg-file-writer'
import { createStreamingJpegFileWriter } from './jpeg-file-writer'

export type FileJpegRowSink = JpegRowSink & {
  /** The streamed file once `close()` succeeded; `null` before that. */
  result: () => StreamedJpegFile | null
  /**
   * Every cleanup step that failed in this sink's sessions, in order. A
   * failing `writeRows` or `close` also lists its own on the error it
   * throws; an `abort()` resolves and records them here only.
   */
  cleanupFailures: () => readonly CleanupFailure[]
}

/**
 * Row sink for full-resolution export that never holds the JPEG in memory:
 * a dedicated JPEG runtime in chunk mode feeds `createStreamingJpegFileWriter`.
 * The engine still receives an (empty) bytes result so its contract holds;
 * callers read the file identity from `result()`.
 */
export function createFileJpegRowSink(input: {
  path: string
  metadata?: JpegExportMetadata | null
  /** The export appends a gain map (`close(trailer)`) after the primary. */
  gainMap?: boolean
  createRuntime?: typeof createLumaJpegRuntimeForNode
}): FileJpegRowSink {
  let finished: StreamedJpegFile | null = null
  const recorded: CleanupFailure[] = []
  const createRuntime = input.createRuntime ?? createLumaJpegRuntimeForNode

  return {
    result: () => finished,
    cleanupFailures: () => recorded,
    createSession({ width, height, quality }) {
      const writer = createStreamingJpegFileWriter({
        path: input.path,
        metadata: input.metadata,
        width,
        height,
        gainMap: input.gainMap,
      })
      let runtime: LumaJpegNodeRuntime | null = null
      let primaryByteLength = 0
      const encoderPromise = createRuntime({
        onChunk: (chunk) => {
          primaryByteLength += chunk.bytes.byteLength
          return writer.write(chunk.bytes)
        },
      }).then((created) => {
        runtime = created
        return created.createEncoder({
          width,
          height,
          quality,
          finishMode: 'chunks',
        })
      })
      let state: 'open' | 'closed' | 'aborted' = 'open'

      function disposeRuntime(): void {
        const created = runtime
        runtime = null
        created?.dispose()
      }

      /** Releases the encoder and the partial file; resolves what failed. */
      async function abortSession(): Promise<CleanupFailure[]> {
        if (state !== 'open') return []
        state = 'aborted'
        const failures: CleanupFailure[] = []
        // A runtime that never started is the operation's own failure.
        const encoder = await encoderPromise.catch(() => null)
        if (encoder) {
          await attemptCleanup(failures, 'abort_jpeg_encoder', () =>
            encoder.abort(),
          )
        }
        await attemptCleanup(failures, 'dispose_jpeg_runtime', disposeRuntime)
        failures.push(...(await writer.abort()))
        return failures
      }

      /** Rethrows `error` with the cleanup that followed it. */
      async function fail(error: unknown): Promise<never> {
        const failures = [
          ...cleanupFailuresOf(error),
          ...(await abortSession()),
        ]
        recorded.push(...failures)
        throw withCleanupFailures(error, failures)
      }

      return {
        async writeRows(rows, rowCount) {
          if (state !== 'open') throw new Error('JPEG_WRITER_CLOSED')
          try {
            const encoder = await encoderPromise
            await encoder.writeRows(rows, rowCount)
          } catch (error) {
            await fail(error)
          }
        },
        async close(trailer) {
          if (state !== 'open') throw new Error('JPEG_WRITER_CLOSED')
          try {
            const encoder = await encoderPromise
            await encoder.finish()
            disposeRuntime()
            finished = await writer.finish(trailer)
            state = 'closed'
            return createBytesOutputResult({
              filename: basename(input.path),
              bytes: new Uint8Array(0),
              ...(trailer ? { gainMap: { primaryByteLength } } : {}),
            })
          } catch (error) {
            return fail(error)
          }
        },
        async abort() {
          recorded.push(...(await abortSession()))
        },
      }
    },
  }
}

/** A row sink whose sessions close to the JPEG's bytes. */
type MemoryJpegRowSink = {
  createSession: (...input: Parameters<JpegRowSink['createSession']>) => Omit<
    JpegRowSinkSession,
    'close'
  > & {
    close: () => Promise<BytesOutputResult>
  }
}

/**
 * Row sink that keeps one small JPEG in memory: the gain map image of a
 * gain-map export, which the engine hands to the file sink on close.
 */
export function createMemoryJpegRowSink(
  createRuntime: typeof createLumaJpegRuntimeForNode = createLumaJpegRuntimeForNode,
): MemoryJpegRowSink {
  return {
    createSession({ width, height, quality }) {
      let runtime: LumaJpegNodeRuntime | null = null
      const encoderPromise = createRuntime().then((created) => {
        runtime = created
        return created.createEncoder({ width, height, quality })
      })
      let state: 'open' | 'closed' | 'aborted' = 'open'

      function disposeRuntime(): void {
        const created = runtime
        runtime = null
        created?.dispose()
      }

      async function abortSession(): Promise<void> {
        if (state !== 'open') return
        state = 'aborted'
        try {
          const encoder = await encoderPromise.catch(() => null)
          await encoder?.abort()
        } finally {
          disposeRuntime()
        }
      }

      return {
        async writeRows(rows, rowCount) {
          if (state !== 'open') throw new Error('JPEG_WRITER_CLOSED')
          const encoder = await encoderPromise
          await encoder.writeRows(rows, rowCount)
        },
        async close() {
          if (state !== 'open') throw new Error('JPEG_WRITER_CLOSED')
          const encoder = await encoderPromise
          const bytes = await encoder.finish()
          state = 'closed'
          disposeRuntime()
          return createBytesOutputResult({ filename: 'gain-map.jpg', bytes })
        },
        abort: abortSession,
      }
    },
  }
}

/**
 * The memory sink with each session on `worker`, which runs the memory
 * sink's own sessions: the rows encode there while this thread works, and
 * the JPEG comes back on close. A session takes the buffer of rows that span
 * it whole and copies other rows.
 */
export function createWorkerJpegRowSink(worker: LmfgWorker): JpegRowSink {
  return {
    createSession({ width, height, quality }) {
      const opened = worker.run({ kind: 'jpeg.open', width, height, quality })
      // A session that cannot open rejects the calls that need it.
      opened.catch(() => undefined)
      return {
        async writeRows(rows, rowCount) {
          const session = await opened
          const owned =
            rows.buffer instanceof ArrayBuffer &&
            rows.byteOffset === 0 &&
            rows.byteLength === rows.buffer.byteLength
              ? rows
              : rows.slice()
          await worker.run(
            { kind: 'jpeg.rows', session, rows: owned, rowCount },
            [owned.buffer as ArrayBuffer],
          )
        },
        async close() {
          const session = await opened
          const bytes = await worker.run({ kind: 'jpeg.close', session })
          return createBytesOutputResult({ filename: 'gain-map.jpg', bytes })
        },
        async abort() {
          // A session that never opened has nothing to release.
          const session = await opened.catch(() => null)
          if (session !== null)
            await worker.run({ kind: 'jpeg.abort', session })
        },
      }
    },
  }
}
