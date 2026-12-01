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

/** Whether the page holds the library, and why not when it does not. */
export type LookLibraryAccess =
  | { readonly kind: 'open'; readonly library: LookLibrary }
  /** A newer build upgraded the library; this one leaves it alone. */
  | { readonly kind: 'needs-newer' }
  /** This browser cannot open it, or it closed under the page. */
  | { readonly kind: 'unavailable' }

/** The ingest rules and the look library, as a page that applies looks reaches them. */
export interface LookAccess {
  /** The ingest rules on a worker, started by the first request. */
  readonly engine: LookEngine
  /** The library once it is open, or why the page holds none. */
  readonly access: () => Promise<LookLibraryAccess>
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
  const unavailable: LookLibraryAccess = { kind: 'unavailable' }
  let access: Promise<LookLibraryAccess> = Promise.resolve(unavailable)
  let lifetime = 0
  return {
    engine,
    access: () => access,
    library: () =>
      access.then((held) => (held.kind === 'open' ? held.library : null)),
    open() {
      const opened = ++lifetime
      access = openLookLibrary({
        engine,
        onClosed: () => {
          if (lifetime === opened) access = Promise.resolve(unavailable)
        },
      }).then(
        (opening): LookLibraryAccess => {
          if (opening.kind === 'needs-newer') return opening
          if (opening.kind !== 'open') return unavailable
          if (lifetime === opened) return opening
          opening.library.close()
          return unavailable
        },
        () => unavailable,
      )
    },
    close() {
      lifetime++
      const closing = access
      access = Promise.resolve(unavailable)
      void closing.then((held) => {
        if (held.kind === 'open') held.library.close()
      })
      // Ends the worker; the next request starts another.
      engine.dispose()
    },
  }
}
