import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LookStripItem } from './mobile-look-strip'
import { MobileLookStrip, scrollTileIntoStrip } from './MobileLookStrip'

function rect(left: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    width,
    top: 0,
    bottom: 60,
    height: 60,
    x: left,
    y: 0,
    toJSON: () => ({}),
  }
}

function items(appliedId: string | null): LookStripItem[] {
  const entry = (id: string) => ({
    key: `src:${id}`,
    applied: id === appliedId,
    entry: {
      id,
      resourceId: 'src',
      title: id,
      sourceUrl: '',
      sourceType: 'catalog-entry' as const,
      catalogUrl: 'https://example.com/catalog.json',
      version: '1.0.0',
      license: 'CC0-1.0',
      cube: { url: '', sha256: id },
      tags: [],
    },
  })
  return [
    { kind: 'original', key: 'original', applied: appliedId === null },
    {
      kind: 'group',
      key: 'group:src:a',
      resourceId: 'src',
      label: null,
      entries: ['a', 'b', 'c', 'd', 'e', 'f'].map(entry),
    },
    { kind: 'import', key: 'import' },
  ]
}

describe('scrollTileIntoStrip', () => {
  it('scrolls the strip only, the nearest way, keeping its 12px padding', () => {
    const scroller = document.createElement('div')
    const tile = document.createElement('button')
    scroller.scrollLeft = 100
    const scrollTo = vi.fn()
    scroller.scrollTo = scrollTo as never
    scroller.getBoundingClientRect = () => rect(0, 393)

    // Past the right edge: bring its right side 12px inside.
    tile.getBoundingClientRect = () => rect(400, 72)
    scrollTileIntoStrip(scroller, tile, 'smooth')
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 191, behavior: 'smooth' })

    // Past the left edge: bring its left side 12px inside.
    tile.getBoundingClientRect = () => rect(-40, 72)
    scrollTileIntoStrip(scroller, tile, 'instant')
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 48, behavior: 'instant' })

    // Already in view: leave the strip where it is.
    scrollTo.mockClear()
    tile.getBoundingClientRect = () => rect(100, 72)
    scrollTileIntoStrip(scroller, tile, 'smooth')
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('mobileLookStrip', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
  })

  it('brings the applied tile into view at once on open, then smoothly', () => {
    const scrollTo = vi.fn()
    // jsdom has no element scrolling to spy on.
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: scrollTo,
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.dataset.mobileLookStrip !== undefined) return rect(0, 393)
        // Every tile reads as past the right edge.
        return rect(500, 72)
      },
    )
    const props = {
      loadingEntryId: null,
      failedEntryId: null,
      entryLoadProgress: null,
      disabled: false,
      appliedNeedsContract: false,
      openingLookId: null,
      onSelectOriginal: vi.fn(),
      onSelectEntry: vi.fn(),
      onCancelEntry: vi.fn(),
      onOpenLook: vi.fn(),
      onOpenPage: vi.fn(),
      onImport: vi.fn(),
      onNewRecipe: vi.fn(),
    }
    const { rerender } = render(
      <MobileLookStrip {...props} items={items('e')} />,
    )
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo.mock.calls[0][0]).toMatchObject({ behavior: 'instant' })

    rerender(<MobileLookStrip {...props} items={items('f')} />)
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scrollTo.mock.calls[1][0]).toMatchObject({ behavior: 'smooth' })
  })

  it('fades only the side with more tiles past it', () => {
    const { container } = render(
      <MobileLookStrip
        items={items(null)}
        loadingEntryId={null}
        failedEntryId={null}
        entryLoadProgress={null}
        disabled={false}
        appliedNeedsContract={false}
        openingLookId={null}
        onSelectOriginal={vi.fn()}
        onSelectEntry={vi.fn()}
        onCancelEntry={vi.fn()}
        onOpenLook={vi.fn()}
        onOpenPage={vi.fn()}
        onImport={vi.fn()}
        onNewRecipe={vi.fn()}
      />,
    )
    const strip = container.querySelector<HTMLElement>(
      '[data-mobile-look-strip]',
    )!
    // jsdom lays nothing out, so nothing overflows: no mask at all.
    expect(strip.style.maskImage).toBe('')

    Object.defineProperty(strip, 'scrollWidth', { value: 800 })
    Object.defineProperty(strip, 'clientWidth', { value: 393 })
    strip.scrollLeft = 0
    act(() => {
      strip.dispatchEvent(new Event('scroll'))
    })
    expect(strip).toHaveAttribute('data-fade-right', 'true')
    expect(strip).not.toHaveAttribute('data-fade-left')
    expect(strip.style.maskImage).toContain('transparent 100%')

    strip.scrollLeft = 200
    act(() => {
      strip.dispatchEvent(new Event('scroll'))
    })
    expect(strip).toHaveAttribute('data-fade-left', 'true')
    expect(strip).toHaveAttribute('data-fade-right', 'true')
  })

  it('names a tile by its catalog title in every state, under one divider per group', () => {
    const entry = {
      id: '3110',
      resourceId: 'src',
      title: 'ARRI 3110 Film A',
      family: 'arri-look-library',
      sourceUrl: '',
      sourceType: 'catalog-entry' as const,
      catalogUrl: 'https://example.com/catalog.json',
      version: '1.0.0',
      license: 'CC0-1.0',
      cube: { url: '', sha256: 'a'.repeat(64) },
      tags: [],
    }
    const strip = (applied: boolean): LookStripItem[] => [
      { kind: 'original', key: 'original', applied: !applied },
      {
        kind: 'group',
        key: 'group:src:3110',
        resourceId: 'src',
        label: 'ARRI',
        entries: [{ key: 'src:3110', entry, applied }],
      },
      { kind: 'import', key: 'import' },
    ]
    const props = {
      failedEntryId: null,
      entryLoadProgress: null,
      disabled: false,
      appliedNeedsContract: false,
      openingLookId: null,
      onSelectOriginal: vi.fn(),
      onSelectEntry: vi.fn(),
      onCancelEntry: vi.fn(),
      onOpenLook: vi.fn(),
      onOpenPage: vi.fn(),
      onImport: vi.fn(),
      onNewRecipe: vi.fn(),
    }
    const titleOf = () => {
      const tile = document.querySelector<HTMLElement>(
        '[data-mobile-look-tile="entry"]',
      )!
      return { state: tile.dataset.state, text: tile.textContent }
    }
    const { rerender } = render(
      <MobileLookStrip {...props} items={strip(false)} loadingEntryId={null} />,
    )
    expect(titleOf()).toEqual({ state: 'idle', text: 'ARRI 3110 Film A' })

    rerender(
      <MobileLookStrip {...props} items={strip(false)} loadingEntryId="3110" />,
    )
    expect(titleOf()).toEqual({ state: 'loading', text: 'ARRI 3110 Film A' })

    rerender(
      <MobileLookStrip {...props} items={strip(true)} loadingEntryId={null} />,
    )
    expect(titleOf()).toEqual({ state: 'applied', text: 'ARRI 3110 Film A' })

    // No eyebrow on the tile; the family is named once, by the divider.
    const group = screen.getByRole('group', { name: 'ARRI' })
    const divider = group.querySelector('[data-mobile-look-group-label]')
    expect(divider).toHaveTextContent('ARRI')
    expect(divider).toHaveAttribute('aria-hidden', 'true')
    expect(within(group).getAllByRole('button')).toHaveLength(1)
  })

  it("opens the user's looks on the photo, and a tap on the applied look opens its page", () => {
    const onOpenLook = vi.fn()
    const onOpenPage = vi.fn()
    const strip = (opening: string | null) => (
      <MobileLookStrip
        items={[
          { kind: 'original', key: 'original', applied: false },
          {
            kind: 'library',
            key: 'library',
            entries: [
              {
                key: 'library:1',
                lookSha256: '1'.repeat(64),
                title: 'Warm Fade',
                applied: true,
              },
              {
                key: 'library:2',
                lookSha256: '2'.repeat(64),
                title: 'Cool Fade',
                applied: false,
              },
            ],
          },
          { kind: 'import', key: 'import' },
        ]}
        loadingEntryId={null}
        failedEntryId={null}
        entryLoadProgress={null}
        openingLookId={opening}
        disabled={false}
        appliedNeedsContract={false}
        onSelectOriginal={vi.fn()}
        onSelectEntry={vi.fn()}
        onCancelEntry={vi.fn()}
        onOpenLook={onOpenLook}
        onOpenPage={onOpenPage}
        onImport={vi.fn()}
        onNewRecipe={vi.fn()}
      />
    )
    const { rerender } = render(strip(null))
    const group = screen.getByRole('group', { name: 'Your looks' })
    fireEvent.click(within(group).getByRole('button', { name: 'Cool Fade' }))
    expect(onOpenLook).toHaveBeenCalledWith('2'.repeat(64))
    fireEvent.click(
      within(group).getByRole('button', {
        name: 'Open the page of Warm Fade',
      }),
    )
    expect(onOpenPage).toHaveBeenCalledOnce()
    expect(onOpenLook).toHaveBeenCalledOnce()

    // A look on its way to the photo shows it on its tile.
    rerender(strip('2'.repeat(64)))
    expect(
      within(group).getByRole('button', { name: 'Cool Fade' }),
    ).toHaveAttribute('data-state', 'loading')
  })

  it('names the active look where no other tile stands for it by where it stands, and opens its page', () => {
    const onOpenPage = vi.fn()
    render(
      <MobileLookStrip
        items={[
          { kind: 'original', key: 'original', applied: false },
          {
            kind: 'active',
            key: 'active',
            title: 'Client Grade',
            standing: 'candidate',
          },
          { kind: 'import', key: 'import' },
        ]}
        loadingEntryId={null}
        failedEntryId={null}
        entryLoadProgress={null}
        openingLookId={null}
        disabled={false}
        appliedNeedsContract
        onSelectOriginal={vi.fn()}
        onSelectEntry={vi.fn()}
        onCancelEntry={vi.fn()}
        onOpenLook={vi.fn()}
        onOpenPage={onOpenPage}
        onImport={vi.fn()}
        onNewRecipe={vi.fn()}
      />,
    )
    const tile = within(
      screen.getByRole('group', { name: 'Not kept' }),
    ).getByRole('button', { name: 'Open the page of Client Grade' })
    // Still waiting for its contract: the amber dot, not the check.
    expect(tile).toHaveAttribute('data-state', 'needs-contract')
    fireEvent.click(tile)
    expect(onOpenPage).toHaveBeenCalledOnce()
  })
})
