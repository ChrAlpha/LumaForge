import type { WorkerJob } from '../runtime/worker-protocol'
import { createMemoryJpegRowSink } from '../services/jpeg-file-sink'
import type { JobOutcome } from './job-server'

type JpegJob = Extract<WorkerJob, { kind: `jpeg.${string}` }>

type HostedSession = ReturnType<
  ReturnType<typeof createMemoryJpegRowSink>['createSession']
>

/**
 * The JPEG sessions one worker thread hosts: sessions of the memory sink the
 * main thread runs without workers, so a JPEG is the same bytes whichever
 * thread encodes it.
 */
export function createJpegJobHost(sink = createMemoryJpegRowSink()) {
  const sessions = new Map<number, HostedSession>()
  let nextSession = 0

  function hosted(session: number): HostedSession {
    const entry = sessions.get(session)
    if (!entry) throw new Error(`JPEG worker session ${session} is not open.`)
    return entry
  }

  return async function runJpegJob(job: JpegJob): Promise<JobOutcome> {
    switch (job.kind) {
      case 'jpeg.open': {
        const session = nextSession
        nextSession += 1
        sessions.set(session, sink.createSession(job))
        return { result: session }
      }
      case 'jpeg.rows':
        await hosted(job.session).writeRows(job.rows, job.rowCount)
        return { result: null }
      case 'jpeg.close': {
        const { bytes } = await hosted(job.session).close()
        sessions.delete(job.session)
        return { result: bytes, transfer: [bytes.buffer as ArrayBuffer] }
      }
      case 'jpeg.abort': {
        const entry = sessions.get(job.session)
        sessions.delete(job.session)
        await entry?.abort()
        return { result: null }
      }
    }
  }
}
