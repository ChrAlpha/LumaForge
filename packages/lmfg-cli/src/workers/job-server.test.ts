import { MessageChannel } from 'node:worker_threads'

import { describe, expect, it, vi } from 'vitest'

import { connectJobPort } from '../runtime/worker-client'
import type { WorkerJob } from '../runtime/worker-protocol'
import { createJobServer } from './job-server'

function windowRead(strip: number): WorkerJob {
  return {
    kind: 'raw.window',
    sessionId: 'session-1',
    request: {
      outputRect: { x: 0, y: strip * 4, width: 8, height: 4 },
      halo: { left: 2, top: 2, right: 2, bottom: 2 },
    },
    strip,
  }
}

function label(job: WorkerJob): string {
  return job.kind === 'raw.window' ? `strip ${job.strip}` : job.kind
}

describe('createJobServer', () => {
  it('runs waiting window reads after every other job, in strip order, whichever port sent them first', async () => {
    const ran: string[] = []
    let release!: () => void
    const running = new Promise<void>((resolve) => {
      release = resolve
    })
    const serve = createJobServer(async (job) => {
      ran.push(label(job))
      if (job.kind === 'raw.init') await running
      return { result: label(job) }
    })
    const a = new MessageChannel()
    const b = new MessageChannel()
    serve(a.port1)
    serve(b.port1)
    const fromA = connectJobPort(a.port2)
    const fromB = connectJobPort(b.port2)

    const first = fromA.run({ kind: 'raw.init', memoryProfile: 'desktop' })
    await vi.waitFor(() => expect(ran).toEqual(['raw.init']))
    // These are sent while the first job runs, which ends before any of
    // them is delivered, as when a job held the thread.
    const replies = [
      fromB.run(windowRead(3)),
      fromA.run(windowRead(1)),
      fromB.run({ kind: 'raw.close', sessionId: 'session-1' }),
      fromA.run(windowRead(0)),
      fromB.run(windowRead(2)),
    ]
    release()

    // Each reply comes back through the port its job came from.
    expect(await Promise.all([first, ...replies])).toEqual([
      'raw.init',
      'strip 3',
      'strip 1',
      'raw.close',
      'strip 0',
      'strip 2',
    ])
    expect(ran).toEqual([
      'raw.init',
      'raw.close',
      'strip 0',
      'strip 1',
      'strip 2',
      'strip 3',
    ])
    a.port1.close()
    b.port1.close()
  })

  it('replies with the error a job threw and runs the next one', async () => {
    const serve = createJobServer(async (job) => {
      if (job.kind === 'raw.init') throw new Error('RAW runtime failed')
      return { result: label(job) }
    })
    const { port1, port2 } = new MessageChannel()
    serve(port1)
    const jobs = connectJobPort(port2)

    await expect(
      jobs.run({ kind: 'raw.init', memoryProfile: 'desktop' }),
    ).rejects.toThrow('RAW runtime failed')
    await expect(jobs.run(windowRead(0))).resolves.toBe('strip 0')
    port1.close()
  })
})
