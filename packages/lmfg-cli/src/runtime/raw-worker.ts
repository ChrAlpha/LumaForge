import type {
  LumaRawDecodeSession,
  LumaRawExportCapability,
  LumaRawQuickOptions,
} from '@lumaforge/luma-raw-runtime'
import { LumaRawRuntimeError } from '@lumaforge/luma-raw-runtime'
import type {
  LumaRawNodeRuntime,
  LumaRawNodeSourceInput,
} from '@lumaforge/luma-raw-runtime/node'
import type {
  ExportStripPlan,
  ExportStripPreparer,
} from '@lumaforge/render-engine/export'

import type { MemoryProfile } from './versions'
import { startLmfgWorker } from './worker-client'
import type { RawSessionMethod } from './worker-protocol'

function ensureNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new LumaRawRuntimeError(
      'RAW_JOB_CANCELLED',
      'RAW runtime job was cancelled.',
    )
  }
}

/** A worker thread running the Node RAW runtime. */
export type RawWorker = {
  /**
   * The thread's runtime behind the Node runtime's interface: a session
   * there decodes or reads while this thread works. As on the Node runtime,
   * a signal is checked when a call starts. A session reading full-width
   * strips top to bottom has its next strip read ahead.
   */
  runtime: LumaRawNodeRuntime
  /**
   * Probes a source's export capability on a session opened and closed for
   * it, in one job: it runs even while this thread is busy, since no reply
   * has to come back before it can start.
   */
  probeExportCapability: (
    source: LumaRawNodeSourceInput,
    options: LumaRawQuickOptions,
    signal?: AbortSignal,
  ) => Promise<LumaRawExportCapability>
  /**
   * The engine's strip preparer for an export attempt, on a session of this
   * thread's runtime: each strip is read and colored there, as
   * `createExportStripPreparer` does on the export's own thread. The signal
   * is checked when a strip starts.
   */
  prepareStrips: (
    session: LumaRawDecodeSession,
    plan: ExportStripPlan,
    signal: AbortSignal,
  ) => ExportStripPreparer
  terminate: () => void
}

export function startRawWorker(input: {
  script: string
  memoryProfile: MemoryProfile
}): RawWorker {
  const worker = startLmfgWorker(input.script)
  const { memoryProfile } = input

  const runtime: LumaRawNodeRuntime = {
    init: () => worker.run({ kind: 'raw.init', memoryProfile }),
    async openSession(source, options = {}, signal) {
      ensureNotAborted(signal)
      const info = await worker.run({
        kind: 'raw.open',
        memoryProfile,
        data: source.data,
        name: source.name,
        size: source.size,
        options,
      })
      const { sessionId } = info
      const call = <T>(
        method: RawSessionMethod,
        args: unknown[],
        callSignal: AbortSignal | undefined,
      ): Promise<T> => {
        ensureNotAborted(callSignal)
        return worker.run({
          kind: 'raw.call',
          sessionId,
          method,
          args,
        }) as Promise<T>
      }
      let disposed = false
      const session: LumaRawDecodeSession = {
        ...info,
        extractEmbeddedPreview: (callSignal) =>
          call('extractEmbeddedPreview', [], callSignal),
        decodeQuick: (quick, callSignal) =>
          call('decodeQuick', [quick], callSignal),
        decodeBoundedHq: (hq, callSignal) =>
          call('decodeBoundedHq', [hq], callSignal),
        probeExportCapability: (callSignal) =>
          call('probeExportCapability', [], callSignal),
        readProcessedWindow: (request, callSignal) =>
          call('readProcessedWindow', [request], callSignal),
        applyCalibration: (profile, callSignal) =>
          call('applyCalibration', [profile], callSignal),
        dispose() {
          if (disposed) return
          disposed = true
          // Best effort, as the Node runtime closes a session.
          worker.run({ kind: 'raw.close', sessionId }).catch(() => undefined)
        },
      }
      return session
    },
    dispose() {
      void worker.terminate()
    },
  }

  return {
    runtime,
    async probeExportCapability(source, options, signal) {
      ensureNotAborted(signal)
      return worker.run({
        kind: 'raw.probe',
        memoryProfile,
        data: source.data,
        name: source.name,
        size: source.size,
        options,
      })
    },
    prepareStrips({ sessionId }, plan, signal) {
      const planned = worker.run({ kind: 'raw.strips', sessionId, plan })
      // A plan that fails rejects the strips that need it.
      planned.catch(() => undefined)
      return async (output, index) => {
        ensureNotAborted(signal)
        await planned
        return worker.run({ kind: 'raw.strip', sessionId, output, index })
      }
    },
    terminate: () => runtime.dispose(),
  }
}
