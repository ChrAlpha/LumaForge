import type { MessagePort } from 'node:worker_threads'

import type { ExportStripPreparer } from '@lumaforge/render-engine/export'
import { createExportStripPreparer } from '@lumaforge/render-engine/export'

import { connectJobPort } from '../runtime/worker-client'
import type { WorkerJob } from '../runtime/worker-protocol'
import type { JobOutcome } from './job-server'

type StripJob = Extract<WorkerJob, { kind: `strips.${string}` }>

/**
 * A strip a worker starts runs to the end: the thread asking for it drops a
 * strip it no longer wants.
 */
const NEVER_ABORTED = new AbortController().signal

type PlannedStrips = {
  port: MessagePort
  prepare: ExportStripPreparer
  /** The strip being prepared, which its window reads are for. */
  strip: number
}

/**
 * The export strips one worker thread colors: the engine's strip preparer
 * for the latest plan, which reads each window from the RAW worker session
 * the plan names, through the port that worker serves, and runs the color
 * graph here, as the export does on its own thread.
 */
export function createStripJobHost() {
  let current: PlannedStrips | null = null

  return async function runStripJob(job: StripJob): Promise<JobOutcome> {
    switch (job.kind) {
      case 'strips.plan': {
        // The previous attempt's strips have all settled.
        current?.port.close()
        const { port, sessionId } = job.reader
        const reader = connectJobPort(port)
        const planned: PlannedStrips = {
          port,
          prepare: createExportStripPreparer(
            job.plan,
            (request) =>
              reader.run({
                kind: 'raw.window',
                sessionId,
                request,
                strip: planned.strip,
              }),
            NEVER_ABORTED,
          ),
          strip: 0,
        }
        current = planned
        return { result: null }
      }
      case 'strips.prepare': {
        if (!current) throw new Error('This worker has no export plan.')
        current.strip = job.index
        const prepared = await current.prepare(job.output, job.index)
        return {
          result: prepared,
          transfer: prepared.rows.flatMap(({ bytes, gainMap }) =>
            (gainMap ? [bytes, gainMap] : [bytes]).map(
              (rows) => rows.buffer as ArrayBuffer,
            ),
          ),
        }
      }
    }
  }
}
