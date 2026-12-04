import type {
  LumaRawDecodeSession,
  LumaRawExportCapability,
  LumaRawProcessedWindow,
  LumaRawProcessedWindowRequest,
  LumaRawRuntimeInfo,
  LumaRawSessionInfo,
} from '@lumaforge/luma-raw-runtime'
import type { LumaRawNodeRuntime } from '@lumaforge/luma-raw-runtime/node'
import type { ExportStripPreparer } from '@lumaforge/render-engine/export'
import { createExportStripPreparer } from '@lumaforge/render-engine/export'

import type { MemoryProfile } from '../runtime/versions'
import type { WorkerJob } from '../runtime/worker-protocol'

type RawJob = Extract<WorkerJob, { kind: `raw.${string}` }>

/**
 * What a job hands back: its result, and work to start once it is sent,
 * which the thread finishes before its next job.
 */
export type JobOutcome = {
  result: unknown
  transfer?: ArrayBuffer[]
  after?: () => Promise<void>
}

type HostedSession = {
  session: LumaRawDecodeSession
  capability: LumaRawExportCapability | null
  /** The strip read ahead of the last full-width strip this session read. */
  ahead: { key: string; window: Promise<LumaRawProcessedWindow> } | null
  /** The engine's strip preparer for the session's latest export plan. */
  strips: ExportStripPreparer | null
}

/**
 * A strip a worker starts runs to the end: the thread asking for it drops a
 * strip it no longer wants.
 */
const NEVER_ABORTED = new AbortController().signal

function windowKey({ outputRect: r, halo: h }: LumaRawProcessedWindowRequest) {
  return `${r.x},${r.y},${r.width},${r.height}/${h.left},${h.top},${h.right},${h.bottom}`
}

/**
 * The strip below `request` when it is a full-width strip of the frame:
 * an export reads its strips top to bottom at one height.
 */
function nextStrip(
  request: LumaRawProcessedWindowRequest,
  capability: LumaRawExportCapability,
): LumaRawProcessedWindowRequest | null {
  const { x, y, width, height } = request.outputRect
  const below = y + height
  if (x !== 0 || width !== capability.width || below >= capability.height)
    return null
  return {
    outputRect: {
      x,
      y: below,
      width,
      height: Math.min(height, capability.height - below),
    },
    halo: request.halo,
  }
}

function transferOf(result: unknown): ArrayBuffer[] {
  const data = (result as { data?: unknown } | null)?.data
  return ArrayBuffer.isView(data) && data.buffer instanceof ArrayBuffer
    ? [data.buffer]
    : []
}

/** The RAW runtime and the sessions one worker thread hosts. */
export function createRawJobHost(
  createRuntime: (memoryProfile: MemoryProfile) => Promise<LumaRawNodeRuntime>,
) {
  let started: Promise<{
    runtime: LumaRawNodeRuntime
    info: LumaRawRuntimeInfo
  }> | null = null
  const sessions = new Map<string, HostedSession>()

  /** The thread's runtime, created and initialized by the first job. */
  function requireRuntime(memoryProfile: MemoryProfile) {
    started ??= createRuntime(memoryProfile).then(async (runtime) => ({
      runtime,
      info: await runtime.init(),
    }))
    return started
  }

  function hosted(sessionId: string): HostedSession {
    const entry = sessions.get(sessionId)
    if (!entry) throw new Error(`RAW worker session ${sessionId} is not open.`)
    return entry
  }

  /**
   * Serves a window, from the read-ahead when it is the one asked for, and
   * reads the next one ahead once the reply is sent: the first full-width
   * strip starts a scan, and each strip read ahead continues it.
   */
  async function readWindow(
    entry: HostedSession,
    request: LumaRawProcessedWindowRequest,
  ): Promise<JobOutcome> {
    const key = windowKey(request)
    const hit = entry.ahead?.key === key
    const pending = hit
      ? entry.ahead!.window
      : entry.session.readProcessedWindow(request)
    entry.ahead = null
    const window = await pending
    const next =
      entry.capability && (hit || request.outputRect.y === 0)
        ? nextStrip(request, entry.capability)
        : null
    return {
      result: window,
      transfer: transferOf(window),
      after: next
        ? () => {
            const ahead = entry.session.readProcessedWindow(next)
            entry.ahead = { key: windowKey(next), window: ahead }
            // A read ahead fails for the request that asks for it, if any.
            return ahead.then(
              () => undefined,
              () => undefined,
            )
          }
        : undefined,
    }
  }

  return async function runRawJob(job: RawJob): Promise<JobOutcome> {
    switch (job.kind) {
      case 'raw.init':
        return { result: (await requireRuntime(job.memoryProfile)).info }
      case 'raw.open': {
        const { runtime } = await requireRuntime(job.memoryProfile)
        const session = await runtime.openSession(
          { data: job.data, name: job.name, size: job.size },
          job.options,
        )
        sessions.set(session.sessionId, {
          session,
          capability: null,
          ahead: null,
          strips: null,
        })
        const info: LumaRawSessionInfo = {
          sessionId: session.sessionId,
          probe: session.probe,
          timings: session.timings,
          ...(session.heap && { heap: session.heap }),
        }
        return { result: info }
      }
      case 'raw.probe': {
        const { runtime } = await requireRuntime(job.memoryProfile)
        const session = await runtime.openSession(
          { data: job.data, name: job.name, size: job.size },
          job.options,
        )
        try {
          return { result: await session.probeExportCapability() }
        } finally {
          session.dispose()
        }
      }
      case 'raw.call': {
        const entry = hosted(job.sessionId)
        if (job.method === 'readProcessedWindow') {
          return readWindow(entry, job.args[0] as LumaRawProcessedWindowRequest)
        }
        const method = entry.session[job.method] as (
          ...args: unknown[]
        ) => Promise<unknown>
        const result = await method.apply(entry.session, job.args)
        if (job.method === 'probeExportCapability')
          entry.capability = result as LumaRawExportCapability
        return { result, transfer: transferOf(result) }
      }
      case 'raw.close': {
        const entry = sessions.get(job.sessionId)
        sessions.delete(job.sessionId)
        entry?.session.dispose()
        return { result: null }
      }
      case 'raw.strips': {
        const entry = hosted(job.sessionId)
        entry.strips = createExportStripPreparer(
          job.plan,
          (request) => entry.session.readProcessedWindow(request),
          NEVER_ABORTED,
        )
        return { result: null }
      }
      case 'raw.strip': {
        const { strips } = hosted(job.sessionId)
        if (!strips) {
          throw new Error(`RAW worker session ${job.sessionId} has no plan.`)
        }
        const prepared = await strips(job.output, job.index)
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
