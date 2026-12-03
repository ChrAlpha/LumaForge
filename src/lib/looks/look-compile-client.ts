import type {
  LookCompileAnswer,
  LookCompileRequest,
  LookVerifyAnswer,
  LookVerifyRequest,
} from './look-compile'
import type {
  LookCompileResponse,
  LookCompileWorkerRequest,
} from './look-compile.worker'

export interface LookCompileWorkerLike {
  postMessage: (message: LookCompileWorkerRequest) => void
  terminate: () => void
  addEventListener: (type: string, listener: (event: never) => void) => void
}

type WorkerFactory = () => LookCompileWorkerLike

const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL('./look-compile.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as LookCompileWorkerLike

/**
 * Compile a stored look on a worker of its own, which ends with the answer.
 * Aborting ends the worker at once and rejects with an `AbortError`; a
 * worker that fails rejects with what it says.
 */
export function compileLookInWorker(
  request: LookCompileRequest,
  signal?: AbortSignal,
  workerFactory: WorkerFactory = defaultWorkerFactory,
): Promise<LookCompileAnswer> {
  return answerOnWorker(
    { kind: 'compile', request },
    signal,
    workerFactory,
  ) as Promise<LookCompileAnswer>
}

/** Verify a file against a stored look on a worker of its own, as a compile runs. */
export function verifyFileInWorker(
  request: LookVerifyRequest,
  signal?: AbortSignal,
  workerFactory: WorkerFactory = defaultWorkerFactory,
): Promise<LookVerifyAnswer> {
  return answerOnWorker(
    { kind: 'verify', request },
    signal,
    workerFactory,
  ) as Promise<LookVerifyAnswer>
}

function answerOnWorker(
  message: LookCompileWorkerRequest,
  signal: AbortSignal | undefined,
  workerFactory: WorkerFactory,
): Promise<LookCompileAnswer | LookVerifyAnswer> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const worker = workerFactory()
    const settle = (done: () => void) => {
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      done()
    }
    const onAbort = () => settle(() => reject(abortError()))
    signal?.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('message', ((
      event: MessageEvent<LookCompileResponse>,
    ) => {
      const response = event.data
      settle(() =>
        response.ok
          ? resolve(response.answer)
          : reject(new Error(response.message)),
      )
    }) as never)
    worker.addEventListener('error', (() =>
      settle(() =>
        reject(new Error("The look compiler's worker stopped.")),
      )) as never)
    worker.addEventListener('messageerror', (() =>
      settle(() =>
        reject(
          new Error("The look compiler's worker sent an unreadable message."),
        ),
      )) as never)
    worker.postMessage(message)
  })
}

function abortError() {
  return new DOMException('The measurement was cancelled.', 'AbortError')
}
