import type { MessagePort } from 'node:worker_threads'
import { MessageChannel } from 'node:worker_threads'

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
   * A port another lmfg worker runs jobs on this thread through, in turn
   * with this thread's own (see `connectJobPort`).
   */
  connect: () => MessagePort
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
    connect() {
      const { port1, port2 } = new MessageChannel()
      // Jobs sent through the port wait for the thread to serve it. A port
      // a failed thread never took is closed here, so they fail.
      worker
        .run({ kind: 'serve', port: port1 }, [port1])
        .catch(() => port1.close())
      return port2
    },
    terminate: () => runtime.dispose(),
  }
}
