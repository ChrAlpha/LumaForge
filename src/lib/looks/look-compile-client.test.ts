import { describe, expect, it, vi } from 'vitest'

import type { LookCompileRequest, LookVerifyRequest } from './look-compile'
import type { LookCompileResponse } from './look-compile.worker'
import type { LookCompileWorkerLike } from './look-compile-client'
import { compileLookInWorker, verifyFileInWorker } from './look-compile-client'

function fakeWorker() {
  const listeners = new Map<string, (event: never) => void>()
  const worker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    addEventListener: (type: string, listener: (event: never) => void) =>
      listeners.set(type, listener),
  } satisfies LookCompileWorkerLike
  return {
    worker,
    answer: (data: LookCompileResponse) =>
      listeners.get('message')!({ data } as never),
    fail: () => listeners.get('error')!({} as never),
  }
}

const request = { targetId: 'adobe-rgbtable-xmp' } as LookCompileRequest
const refused = {
  kind: 'refused',
  reason: 'fidelity',
  message: 'Too far.',
  report: null,
} as const

describe('compiling on a worker', () => {
  it('posts the request to a worker of its own and ends it with the answer', async () => {
    const { worker, answer } = fakeWorker()
    const compiling = compileLookInWorker(request, undefined, () => worker)
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'compile',
      request,
    })
    answer({ ok: true, answer: refused })
    await expect(compiling).resolves.toEqual(refused)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('asks a worker of its own for a verification the same way', async () => {
    const { worker, answer } = fakeWorker()
    const verify = { bytes: new Uint8Array(1) } as unknown as LookVerifyRequest
    const verifying = verifyFileInWorker(verify, undefined, () => worker)
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'verify',
      request: verify,
    })
    const unrecognized = {
      kind: 'refused',
      reason: 'unrecognized',
      targetId: null,
      message: 'No compile target recognizes this file.',
    } as const
    answer({ ok: true, answer: unrecognized })
    await expect(verifying).resolves.toEqual(unrecognized)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('rejects with what a failing compile says, or when the worker stops', async () => {
    const first = fakeWorker()
    const failing = compileLookInWorker(request, undefined, () => first.worker)
    first.answer({ ok: false, message: 'Unknown compile target x.' })
    await expect(failing).rejects.toThrow('Unknown compile target x.')

    const second = fakeWorker()
    const stopped = compileLookInWorker(request, undefined, () => second.worker)
    second.fail()
    await expect(stopped).rejects.toThrow("The look compiler's worker stopped.")
    expect(second.worker.terminate).toHaveBeenCalledOnce()
  })

  it('ends the worker at once when cancelled, and starts none for a cancelled signal', async () => {
    const { worker, answer } = fakeWorker()
    const controller = new AbortController()
    const compiling = compileLookInWorker(
      request,
      controller.signal,
      () => worker,
    )
    controller.abort()
    await expect(compiling).rejects.toMatchObject({ name: 'AbortError' })
    expect(worker.terminate).toHaveBeenCalledOnce()
    // A late answer changes nothing.
    answer({ ok: true, answer: refused })

    const factory = vi.fn(() => fakeWorker().worker)
    await expect(
      compileLookInWorker(request, controller.signal, factory),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(factory).not.toHaveBeenCalled()
  })
})
