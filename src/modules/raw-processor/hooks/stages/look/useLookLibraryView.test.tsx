import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LookAccess, LookLibraryAccess } from '~/lib/looks/look-access'
import type { LibraryEntry, LookLibrary } from '~/lib/looks/look-library'

import { useLookLibraryView } from './useLookLibraryView'

const ok = (id: string, addedAt: number): LibraryEntry =>
  ({
    lookSha256: id,
    title: id,
    state: 'ok',
    record: {} as never,
    addedAt,
  }) as LibraryEntry

function access(held: LookLibraryAccess): LookAccess {
  return {
    engine: {} as LookAccess['engine'],
    access: async () => held,
    library: async () => (held.kind === 'open' ? held.library : null),
  }
}

describe('the library view', () => {
  it('lists readable looks newest first and relists when the library changes', async () => {
    let entries: LibraryEntry[] = [
      ok('old', 1),
      {
        lookSha256: 'future',
        title: null,
        state: 'needs-newer',
        sourceAvailable: true,
      },
      ok('new', 2),
    ]
    let notify = () => {}
    const unsubscribe = vi.fn()
    const library = {
      list: async () => entries,
      subscribe: (listener: () => void) => {
        notify = listener
        return unsubscribe
      },
    } as unknown as LookLibrary
    const looks = access({ kind: 'open', library })
    const { result, unmount } = renderHook(() => useLookLibraryView(looks))

    await waitFor(() => expect(result.current.status).toBe('ready'))
    expect(
      result.current.status === 'ready' &&
        result.current.entries.map((entry) => entry.lookSha256),
    ).toEqual(['new', 'old', 'future'])

    entries = [ok('newest', 3)]
    act(() => notify())
    await waitFor(() =>
      expect(
        result.current.status === 'ready' && result.current.entries.length,
      ).toBe(1),
    )
    unmount()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('says why it holds no library', async () => {
    const newerAccess = access({ kind: 'needs-newer' })
    const newer = renderHook(() => useLookLibraryView(newerAccess))
    await waitFor(() => expect(newer.result.current.status).toBe('needs-newer'))
    const noneAccess = access({ kind: 'unavailable' })
    const none = renderHook(() => useLookLibraryView(noneAccess))
    await waitFor(() => expect(none.result.current.status).toBe('unavailable'))
  })

  it('becomes unavailable when the library closes under the page', async () => {
    let closed = false
    let notify = () => {}
    const library = {
      list: async () => {
        if (closed) throw new Error('The look library closed.')
        return [ok('kept', 1)]
      },
      subscribe: (listener: () => void) => {
        notify = listener
        return () => {}
      },
    } as unknown as LookLibrary
    const looks = access({ kind: 'open', library })
    const { result } = renderHook(() => useLookLibraryView(looks))
    await waitFor(() => expect(result.current.status).toBe('ready'))

    // A newer tab's upgrade closes it, and it tells the page once more.
    closed = true
    act(() => notify())
    await waitFor(() => expect(result.current.status).toBe('unavailable'))
  })
})
