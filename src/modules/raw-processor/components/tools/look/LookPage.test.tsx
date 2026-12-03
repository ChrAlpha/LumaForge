import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LookPageState } from '../../../services/look/active-look'
import { canKeepLook } from '../../../services/look/active-look'
import { setLookSettling } from '../../../state/look-settling.atoms'
import type { LookStage } from '../../ReferenceRenderContext'
import { LookPage } from './LookPage'

const page = (overrides: Partial<LookPageState> = {}): LookPageState => ({
  title: 'Warm Fade',
  standing: 'kept',
  libraryId: 'b'.repeat(64),
  format: 'cube',
  source: {
    kind: 'file',
    format: 'cube',
    filename: 'warm.cube',
    sha256: 'c'.repeat(64),
  },
  lookSha256: 'b'.repeat(64),
  hdrRendition: false,
  ...overrides,
})

function renderPage(
  state: LookPageState | null,
  stage: LookStage = 'scene',
  disabled = false,
  libraryOpen = true,
) {
  const commands = {
    onContractTry: vi.fn(),
    onKeep: vi.fn(),
    onExport: vi.fn(),
    onRemove: vi.fn(),
    onClear: vi.fn(),
  }
  render(
    <LookPage
      page={state}
      stage={stage}
      lookContract={null}
      previewLookReason={null}
      disabled={disabled}
      canKeep={canKeepLook(state, libraryOpen)}
      {...commands}
    />,
  )
  return commands
}

afterEach(() => {
  cleanup()
  setLookSettling(null)
})

describe('the look page', () => {
  it('says what a look would draw on without one: the reference scene, the RAW to open, or the photo', () => {
    renderPage(null)
    expect(screen.getByText(/see it on the reference scene/)).toBeTruthy()
    cleanup()
    renderPage(null, 'no-scene')
    expect(screen.getByText(/stays on for the RAW you open/)).toBeTruthy()
    expect(screen.queryByText(/reference scene/)).toBeNull()
    cleanup()
    renderPage(null, 'photo')
    expect(screen.getByText(/to apply it to the photo/)).toBeTruthy()
  })

  it('shows a kept look with its source and identity, exports and removes it, and offers no Keep', () => {
    const commands = renderPage(page())
    expect(screen.getByText('Kept')).toBeTruthy()
    // The file, its format and the bytes it was built from, each on its row.
    expect(screen.getByTitle('warm.cube')).toHaveTextContent('warm.cube')
    expect(screen.getByText('cube')).toBeTruthy()
    expect(screen.getByTitle('c'.repeat(64))).toHaveTextContent('c'.repeat(12))
    expect(screen.getByText('b'.repeat(12))).toBeTruthy()
    expect(screen.getByText('SDR')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()

    fireEvent.click(
      screen.getByRole('button', { name: 'Export source and contract' }),
    )
    expect(commands.onExport).toHaveBeenCalledWith('b'.repeat(64))
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove from your looks' }),
    )
    expect(commands.onRemove).toHaveBeenCalledWith('b'.repeat(64))
  })

  it('keeps a candidate, which cannot be exported or removed before it is kept', () => {
    const commands = renderPage(
      page({ standing: 'candidate', libraryId: null, hdrRendition: true }),
    )
    expect(screen.getByText('Not kept')).toBeTruthy()
    expect(screen.getByText('SDR and HDR')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Export source and contract' }),
    ).toBeDisabled()
    expect(
      screen.queryByRole('button', { name: 'Remove from your looks' }),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(commands.onKeep).toHaveBeenCalledOnce()
  })

  it('offers no Keep while the library cannot store the look', () => {
    renderPage(
      page({ standing: 'candidate', libraryId: null }),
      'scene',
      false,
      false,
    )
    expect(screen.getByText('Not kept')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('keeps a changed contract over the library look it was opened as', () => {
    const commands = renderPage(
      page({ standing: 'changed', lookSha256: 'd'.repeat(64) }),
    )
    expect(screen.getByText('Changed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep changes' }))
    expect(commands.onKeep).toHaveBeenCalledOnce()
  })

  it('waits to keep while a recipe edit resolves or Keep stores', () => {
    renderPage(page({ standing: 'changed', lookSha256: 'd'.repeat(64) }))
    const keep = screen.getByRole('button', { name: 'Keep changes' })
    act(() => setLookSettling('recipe-edit'))
    expect(keep).toBeDisabled()
    act(() => setLookSettling('keep'))
    expect(keep).toBeDisabled()
    act(() => setLookSettling(null))
    expect(keep).toBeEnabled()
  })

  it('names a catalog source by its entry and license, and has nothing to keep while the contract is pending', () => {
    renderPage(
      page({
        standing: 'candidate',
        libraryId: null,
        lookSha256: null,
        hdrRendition: null,
        source: {
          kind: 'catalog',
          catalog_url: 'https://example.com/catalog.json',
          entry_url: 'https://example.com/entries/portra.json',
          entry_id: 'portra',
          entry_version: '1.0.0',
          license: 'CC0-1.0',
          asset_sha256: 'e'.repeat(64),
        },
      }),
    )
    // The entry, its version, its license and the catalog it came from.
    expect(screen.getByText('portra')).toBeTruthy()
    expect(screen.getByText('1.0.0')).toBeTruthy()
    expect(screen.getByText('CC0-1.0')).toBeTruthy()
    expect(
      screen.getByTitle('https://example.com/catalog.json'),
    ).toHaveTextContent('example.com')
    expect(screen.getByText('Waiting for its contract')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('holds every look action while an export runs or holds the preview, and says why', () => {
    renderPage(page(), 'photo', true)
    expect(
      screen.getByText(
        'Looks cannot change while an export runs or holds the preview.',
      ),
    ).toBeTruthy()
    for (const name of [
      'Export source and contract',
      'Remove from your looks',
      'Clear',
    ])
      expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(screen.getByRole('group')).toBeDisabled()
  })
})
