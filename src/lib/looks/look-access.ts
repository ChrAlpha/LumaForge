import type { LookEngine } from './look-engine'
import { createWorkerLookEngine } from './look-engine-client'
import type { LookLibrary } from './look-library'
import { openLookLibrary } from './look-library'

/**
 * The file names a look picker offers: cubes (LUMIX cubes included), Camera
 * Raw profiles and recipe documents. The engine reads each by its own rules
 * and refuses anything else.
 */
export const LOOK_FILE_ACCEPT = ['.cube', '.xmp', '.json'] as const

/** The ingest rules and the look library, as a page that applies looks reaches them. */
export interface LookAccess {
  /** The ingest rules on a worker, started by the first request. */
  readonly engine: LookEngine
  /**
   * The library once it is open; null while this browser cannot open it, a
   * newer build owns it, or it closed under the page.
   */
  readonly library: () => Promise<LookLibrary | null>
}

/** A page's look access and its lifetime: the page opens it on mount and closes it on unmount. */
export interface LookAccessLifetime extends LookAccess {
  readonly open: () => void
  readonly close: () => void
}

export function createLookAccess(
  engine: LookEngine = createWorkerLookEngine(),
): LookAccessLifetime {
  let library: Promise<LookLibrary | null> = Promise.resolve(null)
  let lifetime = 0
  return {
    engine,
    library: () => library,
    open() {
      const opened = ++lifetime
      library = openLookLibrary({
        engine,
        onClosed: () => {
          if (lifetime === opened) library = Promise.resolve(null)
        },
      }).then(
        (opening) => {
          if (opening.kind !== 'open') return null
          if (lifetime === opened) return opening.library
          opening.library.close()
          return null
        },
        () => null,
      )
    },
    close() {
      lifetime++
      const closing = library
      library = Promise.resolve(null)
      void closing.then((open) => open?.close())
      // Ends the worker; the next request starts another.
      engine.dispose()
    },
  }
}
