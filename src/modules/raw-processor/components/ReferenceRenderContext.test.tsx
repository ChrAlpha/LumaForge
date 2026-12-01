import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ReferenceRenderProvider } from './ReferenceRenderContext'

const calls = vi.hoisted(() => [] as boolean[])

vi.mock('../hooks/useReferenceRender', () => ({
  useReferenceRender: (input: { enabled: boolean }) => {
    calls.push(input.enabled)
    return null
  },
}))

function owner(photoOpen: boolean, photoLoading: boolean) {
  return (
    <ReferenceRenderProvider photoOpen={photoOpen} photoLoading={photoLoading}>
      {null}
    </ReferenceRenderProvider>
  )
}

describe('the reference render owner', () => {
  it('holds the frame until a RAW opens, through a first load that fails, and starts nothing for a replacement', () => {
    const view = render(owner(false, false))
    const held = () => calls.at(-1)
    expect(held()).toBe(true)

    // The first RAW loads: the frame stays for a load that fails.
    view.rerender(owner(false, true))
    expect(held()).toBe(true)
    view.rerender(owner(false, false))
    expect(held()).toBe(true)

    // A RAW opens, then another replaces it: no scene between the two.
    view.rerender(owner(false, true))
    view.rerender(owner(true, false))
    expect(held()).toBe(false)
    view.rerender(owner(false, true))
    expect(held()).toBe(false)
    view.rerender(owner(true, false))
    expect(held()).toBe(false)

    // A reset leaves the stage empty: the scene comes back.
    view.rerender(owner(false, false))
    expect(held()).toBe(true)
  })

  it('starts nothing when the page mounts on a RAW still loading', () => {
    calls.length = 0
    render(owner(false, true))
    expect(calls).not.toContain(true)
  })
})
