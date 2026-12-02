import type { LookCompileAnswer, LookCompileRequest } from './look-compile'
import { compileStoredLook } from './look-compile'

/** The one answer a compile worker sends, then it is ended. */
export type LookCompileResponse =
  | { readonly ok: true; readonly answer: LookCompileAnswer }
  | { readonly ok: false; readonly message: string }

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<LookCompileRequest>) => void) | null
  postMessage: (message: LookCompileResponse, transfer?: Transferable[]) => void
}

// One compile per worker: the page ends the worker with its answer, or to
// cancel it, so a compile never holds the library's own worker.
scope.onmessage = (event) => {
  compileStoredLook(event.data).then(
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
