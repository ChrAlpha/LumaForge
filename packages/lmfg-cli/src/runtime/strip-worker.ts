import type {
  ExportStripPlan,
  ExportStripPreparer,
} from '@lumaforge/render-engine/export'

import { startLmfgWorker } from './worker-client'
import type { StripReader } from './worker-protocol'

/** A worker thread coloring export strips that a RAW worker reads. */
export type StripWorker = {
  /**
   * The engine's strip preparer for an export attempt: each strip's windows
   * are read from the RAW worker session `reader` names, through its port,
   * and colored on this worker, as `createExportStripPreparer` does on the
   * export's own thread. The signal is checked when a strip starts.
   */
  prepareStrips: (
    plan: ExportStripPlan,
    reader: StripReader,
    signal: AbortSignal,
  ) => ExportStripPreparer
  terminate: () => void
}

export function startStripWorker(script: string): StripWorker {
  const worker = startLmfgWorker(script)
  return {
    prepareStrips(plan, reader, signal) {
      const planned = worker.run({ kind: 'strips.plan', plan, reader }, [
        reader.port,
      ])
      // A plan that fails rejects the strips that need it.
      planned.catch(() => undefined)
      return async (output, index) => {
        signal.throwIfAborted()
        await planned
        return worker.run({ kind: 'strips.prepare', output, index })
      }
    },
    terminate: () => void worker.terminate(),
  }
}
