import type {
  LookCompileAnswer,
  LookCompileRequest,
  LookVerifyAnswer,
  LookVerifyRequest,
} from './look-compile'
import { compileStoredLook, verifyAgainstStoredLook } from './look-compile'

/** What a compile worker is asked: one compile, or one verification. */
export type LookCompileWorkerRequest =
  | { readonly kind: 'compile'; readonly request: LookCompileRequest }
  | { readonly kind: 'verify'; readonly request: LookVerifyRequest }

/** The one answer a compile worker sends, then it is ended. */
export type LookCompileResponse =
  | {
      readonly ok: true
      readonly answer: LookCompileAnswer | LookVerifyAnswer
    }
  | { readonly ok: false; readonly message: string }

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<LookCompileWorkerRequest>) => void) | null
  postMessage: (message: LookCompileResponse, transfer?: Transferable[]) => void
}

// One compile or verification per worker: the page ends the worker with its
// answer, or to cancel it, so the measurement never holds the library's own
// worker.
scope.onmessage = (event) => {
  const message = event.data
  const answering: Promise<LookCompileAnswer | LookVerifyAnswer> =
    message.kind === 'compile'
      ? compileStoredLook(message.request)
      : verifyAgainstStoredLook(message.request)
  answering.then(
    (answer) =>
      scope.postMessage(
        { ok: true, answer },
        answer.kind === 'compiled' ? [answer.artifact.bytes.buffer] : [],
      ),
    (error: unknown) =>
      scope.postMessage({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }),
  )
}
