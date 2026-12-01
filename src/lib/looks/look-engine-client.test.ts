// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { LookEngineWorkerLike } from './look-engine-client'
import { createWorkerLookEngine } from './look-engine-client'
import type {
  LookEngineRequest,
  LookEngineResponse,
} from './look-library.worker'

/** A worker stand-in that answers each request with the given handler. */
function fakeWorker(
  answer: (request: LookEngineRequest) => LookEngineResponse | 'crash',
) {
  const listeners = new Map<string, (event: never) => void>()
  const worker: LookEngineWorkerLike & { terminated: boolean } = {
    terminated: false,
    postMessage(request) {
      queueMicrotask(() => {
        const response = answer(request)
        if (response === 'crash') listeners.get('error')?.({} as never)
        else listeners.get('message')?.({ data: response } as never)
      })
    },
    terminate() {
      worker.terminated = true
    },
    addEventListener(type, listener) {
      listeners.set(type, listener)
    },
  }
  return worker
}

const request = { filename: 'look.cube', bytes: new Uint8Array() }

describe('the look worker client', () => {
  it('returns each answer to its own request', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = []
    const engine = createWorkerLookEngine(() => {
      const worker = fakeWorker((message) => ({
        id: message.id,
        ok: true,
        op: 'ingest',
        result: {
          kind: 'refused',
          refusal: { code: 'format-unsupported', message: `#${message.id}` },
        },
      }))
      workers.push(worker)
      return worker
    })
    const [first, second] = await Promise.all([
      engine.ingest(request),
      engine.ingest(request),
    ])
    expect(first).toMatchObject({ refusal: { message: '#1' } })
    expect(second).toMatchObject({ refusal: { message: '#2' } })
    expect(workers).toHaveLength(1)
  })

  it("asks the worker for a look export's contract file and refuses another kind of answer", async () => {
    const contract = {
      role: 'display-look',
      input: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
      output: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
    } as const
    const file = { role: 'display-look' as const, input_gamut: 'srgb-rec709' }
    const asked: LookEngineRequest[] = []
    const engine = createWorkerLookEngine(() =>
      fakeWorker((message) => {
        asked.push(message)
        return asked.length === 1
          ? { id: message.id, ok: true, op: 'contract-file', file }
          : {
              id: message.id,
              ok: true,
              op: 'ingest',
              result: {
                kind: 'refused',
                refusal: { code: 'format-unsupported', message: '' },
              },
            }
      }),
    )
    await expect(engine.contractFile(contract)).resolves.toEqual(file)
    expect(asked[0]).toMatchObject({ op: 'contract-file', contract })
    await expect(engine.contractFile(contract)).rejects.toThrow(
      'another kind of request',
    )
  })

  it('rejects what a failed worker held and starts another for the next request', async () => {
    let crash = true
    const workers: ReturnType<typeof fakeWorker>[] = []
    const engine = createWorkerLookEngine(() => {
      const worker = fakeWorker((message) =>
        crash
          ? 'crash'
          : {
              id: message.id,
              ok: false,
              message: 'parse threw',
            },
      )
      workers.push(worker)
      return worker
    })
    await expect(engine.ingest(request)).rejects.toThrow(
      'The look worker stopped.',
    )
    expect(workers[0].terminated).toBe(true)
    crash = false
    await expect(engine.ingest(request)).rejects.toThrow('parse threw')
    expect(workers).toHaveLength(2)
  })
})
