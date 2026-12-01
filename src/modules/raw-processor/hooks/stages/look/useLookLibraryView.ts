import { useEffect, useState } from 'react'

import type { LookAccess } from '~/lib/looks/look-access'
import type { LibraryEntry } from '~/lib/looks/look-library'

/** What the page shows of the look library. */
export type LookLibraryView =
  | { readonly status: 'opening' }
  /** This browser cannot open the library, or it closed under the page. */
  | { readonly status: 'unavailable' }
  /** A newer build upgraded it; this one leaves it alone. */
  | { readonly status: 'needs-newer' }
  | { readonly status: 'ready'; readonly entries: readonly LibraryEntry[] }

/** Readable looks newest first, then the entries this build cannot open. */
function ordered(entries: readonly LibraryEntry[]): LibraryEntry[] {
  const rank = (entry: LibraryEntry) =>
    entry.state === 'ok' ? entry.addedAt : Number.NEGATIVE_INFINITY
  return [...entries].sort((left, right) => rank(right) - rank(left))
}

/**
 * The library's entries, listed when the page opens it and again whenever
 * it changes, here or in another tab. Call it after the page opens its look
 * access, so the first read finds the opening.
 */
export function useLookLibraryView(looks: LookAccess): LookLibraryView {
  const [view, setView] = useState<LookLibraryView>({ status: 'opening' })

  useEffect(() => {
    let live = true
    let unsubscribe = () => {}
    void looks.access().then((held) => {
      if (!live) return
      if (held.kind !== 'open') {
        setView({ status: held.kind })
        return
      }
      const relist = () => {
        held.library.list().then(
          (entries) => {
            if (live) setView({ status: 'ready', entries: ordered(entries) })
          },
          () => {
            if (live) setView({ status: 'unavailable' })
          },
        )
      }
      unsubscribe = held.library.subscribe(relist)
      relist()
    })
    return () => {
      live = false
      unsubscribe()
      setView({ status: 'opening' })
    }
  }, [looks])

  return view
}
