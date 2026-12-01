// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLookAccess } from './look-access'
import type { LookEngine } from './look-engine'
import type {
  LibraryOpening,
  LookLibrary,
  OpenLookLibraryOptions,
} from './look-library'
import { openLookLibrary } from './look-library'

vi.mock('./look-library', () => ({ openLookLibrary: vi.fn() }))

/** Each opening the page asks for, answered when the test says. */
function openings() {
  const asked: Array<{
    options: OpenLookLibraryOptions
    answer: (opening: LibraryOpening) => void
    library: LookLibrary & { close: ReturnType<typeof vi.fn> }
  }> = []
  vi.mocked(openLookLibrary).mockImplementation(
    (options = {}) =>
      new Promise((resolve) => {
        asked.push({
          options,
          answer: resolve,
          library: { close: vi.fn() } as unknown as LookLibrary & {
            close: ReturnType<typeof vi.fn>
          },
        })
      }),
  )
  return asked
}

function engine(): LookEngine {
  return {
    ingest: vi.fn(),
    rebuild: vi.fn(),
    contractFile: vi.fn(),
    dispose: vi.fn(),
  }
}

afterEach(() => {
  vi.mocked(openLookLibrary).mockReset()
})

describe("a page's look access", () => {
  it('answers the library once it opens, over the engine it holds', async () => {
    const asked = openings()
    const rules = engine()
    const access = createLookAccess(rules)
    access.open()
    expect(asked[0].options.engine).toBe(rules)

    asked[0].answer({ kind: 'open', library: asked[0].library })
    await expect(access.library()).resolves.toBe(asked[0].library)
  })

  it('answers no library while the browser cannot open it or a newer build owns it', async () => {
    const asked = openings()
    const access = createLookAccess(engine())
    access.open()
    asked[0].answer({ kind: 'needs-newer' })
    await expect(access.library()).resolves.toBeNull()
    await expect(access.access()).resolves.toEqual({ kind: 'needs-newer' })

    access.close()
    access.open()
    asked[1].answer({ kind: 'unavailable', message: 'no IndexedDB' })
    await expect(access.library()).resolves.toBeNull()
    await expect(access.access()).resolves.toEqual({ kind: 'unavailable' })
  })

  it('closes an opening a remount replaced, and a library that closed under the page is gone only for its own mount', async () => {
    const asked = openings()
    const rules = engine()
    const access = createLookAccess(rules)
    // A StrictMode replay: open, close, open again before the first answers.
    access.open()
    access.close()
    access.open()
    expect(rules.dispose).toHaveBeenCalledOnce()

    asked[0].answer({ kind: 'open', library: asked[0].library })
    asked[1].answer({ kind: 'open', library: asked[1].library })
    await expect(access.library()).resolves.toBe(asked[1].library)
    expect(asked[0].library.close).toHaveBeenCalledOnce()

    // The replaced mount's library reporting its close changes nothing.
    asked[0].options.onClosed?.('closed')
    await expect(access.library()).resolves.toBe(asked[1].library)
    // The current one's does.
    asked[1].options.onClosed?.('version-change')
    await expect(access.library()).resolves.toBeNull()
  })

  it("closes the library and ends the engine's worker when the page closes", async () => {
    const asked = openings()
    const rules = engine()
    const access = createLookAccess(rules)
    access.open()
    asked[0].answer({ kind: 'open', library: asked[0].library })
    await access.library()

    access.close()

    await expect(access.library()).resolves.toBeNull()
    await vi.waitFor(() => expect(asked[0].library.close).toHaveBeenCalled())
    expect(rules.dispose).toHaveBeenCalledOnce()
  })
})
