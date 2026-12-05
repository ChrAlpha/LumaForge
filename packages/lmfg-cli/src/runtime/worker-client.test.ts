import { MessageChannel } from 'node:worker_threads'

import { describe, expect, it } from 'vitest'

import { createJobServer } from '../workers/job-server'
import { connectJobPort } from './worker-client'

describe('connectJobPort', () => {
  it('rejects the jobs a port still held when it closes, and every later one', async () => {
    const serve = createJobServer(
      // The thread at the other end never finishes the job.
      () => new Promise(() => undefined),
    )
    const { port1, port2 } = new MessageChannel()
    serve(port1)
    const jobs = connectJobPort(port2)

    const held = jobs.run({ kind: 'raw.init', memoryProfile: 'desktop' })
    port1.close()

    await expect(held).rejects.toMatchObject({ code: 'render.failed' })
    await expect(
      jobs.run({ kind: 'raw.close', sessionId: 'session-1' }),
    ).rejects.toMatchObject({ code: 'render.failed' })
  })
})
