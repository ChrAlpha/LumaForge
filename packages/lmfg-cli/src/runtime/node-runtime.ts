import type { LumaJpegNodeRuntime } from '@lumaforge/luma-jpeg-runtime/node'
import { createLumaJpegRuntimeForNode } from '@lumaforge/luma-jpeg-runtime/node'
import type { LumaRawNodeRuntime } from '@lumaforge/luma-raw-runtime/node'
import { createLumaRawRuntimeForNode } from '@lumaforge/luma-raw-runtime/node'

import { LmfgError, toLmfgError } from '../protocol/errors'
import type { RawWorker } from './raw-worker'
import { startRawWorker } from './raw-worker'
import type { MemoryProfile } from './versions'
import { resolveWorkerScript } from './versions'

/** Worker threads a runtime can start once the worker script is built. */
export type LmfgWorkers = {
  /** The built worker thread script. */
  readonly script: string
  /**
   * The RAW runtime of the RAW worker thread, so its sessions decode and
   * read while this thread works.
   */
  raw: () => Promise<LumaRawNodeRuntime>
  /** Probes a source's export capability on the RAW worker thread. */
  probeExportCapability: RawWorker['probeExportCapability']
}

export type LmfgRuntime = {
  readonly memoryProfile: MemoryProfile
  /** Null before the worker script is built: everything runs on this thread. */
  readonly workers: LmfgWorkers | null
  raw: () => Promise<LumaRawNodeRuntime>
  jpeg: () => Promise<LumaJpegNodeRuntime>
  dispose: () => void
}

async function startRawRuntime(
  create: () => Promise<LumaRawNodeRuntime> | LumaRawNodeRuntime,
): Promise<LumaRawNodeRuntime> {
  let runtime: LumaRawNodeRuntime | null = null
  try {
    runtime = await create()
    await runtime.init()
    return runtime
  } catch (error) {
    runtime?.dispose()
    const mapped = toLmfgError(error)
    throw mapped.code === 'internal'
      ? new LmfgError('runtime.unavailable', {
          message: `RAW runtime failed to start: ${mapped.message}`,
          cause: error,
        })
      : mapped
  }
}

export function createLmfgRuntime(input: {
  memoryProfile: MemoryProfile
}): LmfgRuntime {
  const { memoryProfile } = input
  const workerScript = resolveWorkerScript()
  let rawPromise: Promise<LumaRawNodeRuntime> | null = null
  let rawWorkerPromise: Promise<LumaRawNodeRuntime> | null = null
  let jpegPromise: Promise<LumaJpegNodeRuntime> | null = null
  let disposed = false

  function assertLive() {
    if (disposed)
      throw new LmfgError('internal', { message: 'Runtime already disposed.' })
  }

  let rawWorker: RawWorker | null = null
  const startedRawWorker = (script: string) => {
    assertLive()
    rawWorker ??= startRawWorker({ script, memoryProfile })
    return rawWorker
  }
  const workers: LmfgWorkers | null = workerScript
    ? {
        script: workerScript,
        raw() {
          const { runtime } = startedRawWorker(workerScript)
          rawWorkerPromise ??= startRawRuntime(() => runtime)
          return rawWorkerPromise
        },
        probeExportCapability: (source, options, signal) =>
          startedRawWorker(workerScript).probeExportCapability(
            source,
            options,
            signal,
          ),
      }
    : null

  return {
    memoryProfile,
    workers,
    raw() {
      assertLive()
      rawPromise ??= startRawRuntime(() =>
        createLumaRawRuntimeForNode({ memoryProfile }),
      )
      return rawPromise
    },
    jpeg() {
      assertLive()
      jpegPromise ??= createLumaJpegRuntimeForNode().catch((error: unknown) => {
        throw new LmfgError('runtime.unavailable', {
          message: `JPEG runtime failed to start: ${String(error)}`,
          cause: error,
        })
      })
      return jpegPromise
    },
    dispose() {
      if (disposed) return
      disposed = true
      void rawPromise
        ?.then((runtime) => runtime.dispose())
        .catch(() => undefined)
      rawWorker?.terminate()
      void jpegPromise
        ?.then((runtime) => runtime.dispose())
        .catch(() => undefined)
    },
  }
}
