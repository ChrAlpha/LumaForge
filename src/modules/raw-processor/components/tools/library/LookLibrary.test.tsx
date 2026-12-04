import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LibraryEntry } from '~/lib/looks/look-library'

import type { LookLibraryView } from '../../../hooks/stages/look/useLookLibraryView'
import type { LookPageState } from '../../../services/look/active-look'
import { LookLibrary } from './LookLibrary'

const okEntry = (id: string, title: string): LibraryEntry =>
  ({
    lookSha256: id,
    title,
    state: 'ok',
    record: {} as never,
    addedAt: 1,
  }) as LibraryEntry

function renderLibrary(
  library: LookLibraryView,
  page: LookPageState | null = null,
) {
  const commands = {
    onLookLoad: vi.fn(),
    onNewRecipe: vi.fn(),
    onOpen: vi.fn(),
    onRemove: vi.fn(),
  }
  render(
    <LookLibrary
      library={library}
      page={page}
      disabled={false}
      {...commands}
    />,
  )
  return commands
}

afterEach(cleanup)

describe('the look library', () => {
  it('lists the kept looks, marks the active one and opens a look when chosen', () => {
    const commands = renderLibrary(
      {
        status: 'ready',
        entries: [
          okEntry('a'.repeat(64), 'Warm'),
          okEntry('b'.repeat(64), 'Cool'),
        ],
      },
      {
        title: 'Cool',
        standing: 'kept',
        libraryId: 'b'.repeat(64),
        format: 'cube',
        source: {
          kind: 'file',
          format: 'cube',
          filename: 'cool.cube',
          sha256: 'c'.repeat(64),
        },
        lookSha256: 'b'.repeat(64),
        hdrRendition: false,
      },
    )
    expect(screen.getByRole('button', { name: 'Cool' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Warm' }))
    expect(commands.onOpen).toHaveBeenCalledWith('a'.repeat(64))
  })

  it('tells same-title looks apart by the identity their pages show', () => {
    const commands = renderLibrary({
      status: 'ready',
      entries: [
        okEntry('a'.repeat(64), 'Warm'),
        okEntry('b'.repeat(64), 'Warm'),
        okEntry('c'.repeat(64), 'Cool'),
      ],
    })
    fireEvent.click(
      screen.getByRole('button', { name: `Warm ${'b'.repeat(12)}` }),
    )
    expect(commands.onOpen).toHaveBeenCalledWith('b'.repeat(64))
    expect(screen.getByRole('button', { name: 'Cool' })).toBeTruthy()
  })

  it('shows a candidate on the page as not kept', () => {
    renderLibrary(
      { status: 'ready', entries: [] },
      {
        title: 'Trial',
        standing: 'candidate',
        libraryId: null,
        format: 'cube',
        source: {
          kind: 'file',
          format: 'cube',
          filename: 't.cube',
          sha256: 'c'.repeat(64),
        },
        lookSha256: null,
        hdrRendition: null,
      },
    )
    expect(screen.getByText('Trial')).toBeTruthy()
    expect(screen.getByText('Not kept')).toBeTruthy()
    expect(screen.getByText(/Looks you add are kept here/)).toBeTruthy()
  })

  it('names entries this build cannot open and offers to remove only a damaged one', () => {
    const commands = renderLibrary({
      status: 'ready',
      entries: [
        {
          lookSha256: 'd'.repeat(64),
          title: null,
          state: 'needs-newer',
          sourceAvailable: true,
        },
        {
          lookSha256: 'e'.repeat(64),
          title: 'Broken',
          state: 'damaged',
          issue: 'The source bytes are missing.',
          record: null,
          sourceAvailable: false,
        },
      ],
    })
    expect(screen.getByText('Needs a newer LumaForge')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Needs a newer/ })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Broken from your looks' }),
    )
    expect(commands.onRemove).toHaveBeenCalledWith('e'.repeat(64))
  })

  it('says why it lists nothing while the library cannot open', () => {
    renderLibrary({ status: 'unavailable' })
    expect(screen.getByRole('status')).toHaveTextContent(/cannot keep looks/)
    cleanup()
    renderLibrary({ status: 'needs-newer' })
    expect(screen.getByRole('status')).toHaveTextContent(/A newer LumaForge/)
  })
})
