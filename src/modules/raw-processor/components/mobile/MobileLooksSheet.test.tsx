import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '~/test/resize-observer'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import type { UseOnlineLutSourcesResult } from '../../hooks/useOnlineLutSources'
import type { LookPageState } from '../../services/look/active-look'
import { confirmedLookContract } from '../../services/look/look-contract.fixture'
import { mobileLookControlsFixture } from './mobile-look-controls.fixture'
import { MobileLooksSheet } from './MobileLooksSheet'

const baseProps = {
  openOn: 'overview' as const,
  onClose: vi.fn(),
  onChangeContract: vi.fn(),
  onEditRecipe: vi.fn(),
  look: mobileLookControlsFixture(),
}

function onlineLutSourcesFixture(
  loadEntry = vi.fn(async (): Promise<'loaded'> => 'loaded'),
): UseOnlineLutSourcesResult {
  return {
    state: {
      resources: [
        {
          id: 'source-1',
          url: 'https://profiles.example.com/catalog.json',
          type: 'catalog',
          label: 'Profiles catalog',
          fromQuery: true,
        },
      ],
      entries: [
        {
          id: 'kodak-2383-rec709',
          resourceId: 'source-1',
          title: 'Kodak 2383 Rec.709',
          sourceUrl: 'https://profiles.example.com/kodak-2383-rec709.json',
          sourceType: 'catalog-entry',
          catalogUrl: 'https://example.com/catalog.json',
          version: '1.0.0',
          license: 'CC0-1.0',
          cube: {
            url: 'https://profiles.example.com/kodak-2383-rec709.cube',
            sha256:
              '9c56cc51b374c3ba189210d5b6d4bf57790d351c96c47c02190ecf1e430635ab',
            title: 'Kodak 2383 Rec.709',
          },
          preview: {
            url: 'https://profiles.example.com/previews/kodak-2383-rec709.webp',
            mediaType: 'image/webp',
            bytes: 4096,
            width: 320,
            height: 180,
            title: 'Kodak 2383 Rec.709',
          },
          tags: [],
        },
      ],
      issues: [],
      activeResourceId: 'source-1',
      isLoading: false,
    },
    sourceUrlInput: '',
    setSourceUrlInput: vi.fn(),
    addSourceFromInput: vi.fn(),
    refreshSource: vi.fn(),
    removeSource: vi.fn(),
    loadEntry,
    loadingEntryId: null,
    failedEntryId: null,
    entryLoadProgress: null,
    cancelEntryLoad: vi.fn(),
    loadedEntry: null,
    activateCatalogs: vi.fn(),
    resourceActivation: { 'source-1': 'ready' },
    catalogActivation: 'ready',
    share: {
      enabled: false,
      url: '',
      copy: vi.fn().mockResolvedValue(undefined),
    },
  }
}

function withManyOnlineEntries(fixture: UseOnlineLutSourcesResult) {
  const [firstEntry] = fixture.state.entries
  fixture.state = {
    ...fixture.state,
    entries: [
      firstEntry,
      {
        ...firstEntry,
        id: 'ektachrome-e100',
        title: 'Ektachrome E100',
        sourceUrl: 'https://profiles.example.com/ektachrome-e100.json',
        cube: {
          ...firstEntry.cube,
          title: 'Ektachrome E100',
          url: 'https://profiles.example.com/ektachrome-e100.cube',
        },
      },
      {
        ...firstEntry,
        id: 'portra-400',
        title: 'Portra 400',
        sourceUrl: 'https://profiles.example.com/portra-400.json',
        cube: {
          ...firstEntry.cube,
          title: 'Portra 400',
          url: 'https://profiles.example.com/portra-400.cube',
        },
      },
      {
        ...firstEntry,
        id: 'vision3-250d',
        title: 'Vision3 250D',
        sourceUrl: 'https://profiles.example.com/vision3-250d.json',
        cube: {
          ...firstEntry.cube,
          title: 'Vision3 250D',
          url: 'https://profiles.example.com/vision3-250d.cube',
        },
      },
      {
        ...firstEntry,
        id: 'velvia-50',
        title: 'Velvia 50',
        sourceUrl: 'https://profiles.example.com/velvia-50.json',
        cube: {
          ...firstEntry.cube,
          title: 'Velvia 50',
          url: 'https://profiles.example.com/velvia-50.cube',
        },
      },
    ],
  }

  return fixture
}

describe('mobileLooksSheet', () => {
  beforeEach(() => stubResizeObserver())

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('renders the Looks sheet and closes via the close button', async () => {
    const onClose = vi.fn()
    render(<MobileLooksSheet {...baseProps} onClose={onClose} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('data-mobile-substrate', 'ink-sheet')
    expect(dialog).toHaveAccessibleName('Looks')
    // Choosing and tuning the look lives in the Look deck now: no current
    // LUT card, no Strength, no contract editor in the sheet.
    expect(screen.queryByText('Current LUT')).toBeNull()
    expect(screen.queryByRole('tablist', { name: 'Strength' })).toBeNull()
    expect(screen.queryByLabelText('Search LUT contract')).toBeNull()

    await userEvent.click(
      screen.getByRole('button', { name: 'Close your looks' }),
    )

    expect(onClose).toHaveBeenCalled()
  })

  it('tells same-title looks apart by the identity their pages show', async () => {
    const entry = (id: string, title: string) =>
      ({
        lookSha256: id.repeat(64),
        title,
        state: 'ok',
        record: { title },
        addedAt: 1,
      }) as never
    const look = mobileLookControlsFixture({
      library: {
        status: 'ready',
        entries: [entry('a', 'Warm'), entry('b', 'Warm'), entry('c', 'Cool')],
      },
    })
    render(<MobileLooksSheet {...baseProps} look={look} />)
    await userEvent.click(
      screen.getByRole('button', { name: `Warm ${'b'.repeat(12)}` }),
    )
    expect(look.onLookOpen).toHaveBeenCalledWith('b'.repeat(64))
    expect(screen.getByRole('button', { name: 'Cool' })).toBeInTheDocument()
  })

  it('opens a big source in full, loads a look from it, and closes so the photo shows it', async () => {
    const onClose = vi.fn()
    const loadEntry = vi.fn().mockResolvedValue('loaded' as const)
    render(
      <MobileLooksSheet
        {...baseProps}
        onClose={onClose}
        look={mobileLookControlsFixture({
          onlineLutSources: withManyOnlineEntries(
            onlineLutSourcesFixture(loadEntry),
          ),
        })}
      />,
    )

    expect(screen.getByRole('dialog')).toHaveAttribute(
      'data-mobile-looks-view',
      'overview',
    )
    // The looks themselves are on the strip; the sheet lists none inline.
    expect(screen.queryByRole('button', { name: /^load /i })).toBeNull()

    const all = screen.getByRole('button', {
      name: 'All 5 LUTs from Profiles catalog',
    })
    expect(all).toHaveTextContent('All 5 LUTs')
    expect(all).toHaveClass('min-h-11')
    await userEvent.click(all)

    expect(screen.getByRole('dialog')).toHaveAttribute(
      'data-mobile-looks-view',
      'catalog',
    )

    await userEvent.click(
      screen.getByRole('button', { name: /load kodak 2383 rec.709/i }),
    )
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })

    expect(loadEntry).toHaveBeenCalledWith('kodak-2383-rec709')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('offers no full catalog for a source with a single look', () => {
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({
          onlineLutSources: onlineLutSourcesFixture(),
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: /^all /i })).toBeNull()
    expect(screen.getByText('1 LUT')).toBeInTheDocument()
  })

  it('acks the mobile LUT entry load click before the load resolves', async () => {
    const rafQueue: FrameRequestCallback[] = []
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        rafQueue.push(callback)
        return rafQueue.length
      }),
    )
    const loadHandle: { resolve: (() => void) | null } = { resolve: null }
    const loadEntry = vi.fn(
      () =>
        new Promise<'loaded'>((resolve) => {
          loadHandle.resolve = () => resolve('loaded')
        }),
    )

    try {
      render(
        <MobileLooksSheet
          {...baseProps}
          look={mobileLookControlsFixture({
            onlineLutSources: withManyOnlineEntries(
              onlineLutSourcesFixture(loadEntry),
            ),
          })}
        />,
      )

      await userEvent.click(
        screen.getByRole('button', {
          name: /all 5 luts from profiles catalog/i,
        }),
      )

      const loadButton = screen.getByRole('button', {
        name: /load kodak 2383 rec.709/i,
      })
      expect(loadButton).not.toHaveAttribute('aria-busy', 'true')

      await userEvent.click(loadButton)

      expect(
        await screen.findByRole('button', {
          name: /cancel download of kodak 2383 rec\.709/i,
          busy: true,
        }),
      ).toBeInTheDocument()
      expect(loadEntry).not.toHaveBeenCalled()

      const queued = rafQueue.splice(0)
      await act(async () => {
        for (const callback of queued) callback(performance.now())
        await Promise.resolve()
      })

      expect(loadEntry).toHaveBeenCalledWith('kodak-2383-rec709')

      await act(async () => {
        loadHandle.resolve?.()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('lets the user add an online LUT source URL from the mobile sheet', async () => {
    const fixture = onlineLutSourcesFixture()
    fixture.sourceUrlInput = 'https://profiles.example.com/extra.json'
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    const input = screen.getByLabelText(/online lut source url/i)
    await userEvent.click(input)
    await userEvent.keyboard('{Enter}')

    expect(fixture.addSourceFromInput).toHaveBeenCalledTimes(1)

    await userEvent.click(
      screen.getByRole('button', { name: /add lut source/i }),
    )

    expect(fixture.addSourceFromInput).toHaveBeenCalledTimes(2)
  })

  it('disables the add button when the online LUT source URL is empty', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.sourceUrlInput = ''
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    expect(
      screen.getByRole('button', { name: /add lut source/i }),
    ).toBeDisabled()
  })

  it('refreshes an online LUT source from the mobile sheet', async () => {
    const fixture = onlineLutSourcesFixture()
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /refresh profiles catalog/i }),
    )

    expect(fixture.refreshSource).toHaveBeenCalledWith('source-1')
  })

  it('removes an online LUT source from the mobile sheet', async () => {
    const fixture = onlineLutSourcesFixture()
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /remove profiles catalog/i }),
    )

    expect(fixture.removeSource).toHaveBeenCalledWith('source-1')
  })

  it('marks the active resource as loading and disables its refresh button', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.state = {
      ...fixture.state,
      isLoading: true,
      activeResourceId: 'source-1',
    }
    fixture.resourceActivation = { 'source-1': 'loading' }
    fixture.catalogActivation = 'loading'
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    const refreshButton = screen.getByRole('button', {
      name: /refresh profiles catalog/i,
    })
    expect(refreshButton).toBeDisabled()
    expect(refreshButton).toHaveAttribute('aria-busy', 'true')
  })

  it('copies the share URL when the mobile share button is tapped', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    const fixture = onlineLutSourcesFixture()
    fixture.share = {
      enabled: true,
      url: '/raw?luts=https%3A%2F%2Fprofiles.example.com%2Fcatalog.json',
      copy,
    }
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /copy lut source link/i }),
    )

    expect(copy).toHaveBeenCalledTimes(1)
  })

  it('disables the mobile share button when there is nothing to share', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.share = {
      enabled: false,
      url: '',
      copy: vi.fn().mockResolvedValue(undefined),
    }
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    expect(
      screen.getByRole('button', { name: /copy lut source link/i }),
    ).toBeDisabled()
  })

  it('keeps the source controls at mobile touch-target size', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.sourceUrlInput = 'https://profiles.example.com/extra.json'
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    expect(
      screen.getByRole('button', { name: 'Close your looks' }),
    ).toHaveClass('size-[44px]')
    expect(
      screen.getByRole('button', { name: /copy lut source link/i }),
    ).toHaveClass('size-[44px]')
    expect(screen.getByRole('button', { name: /add lut source/i })).toHaveClass(
      'size-[44px]',
    )
    expect(
      screen.getByRole('button', { name: /refresh profiles catalog/i }),
    ).toHaveClass('size-[44px]')
    expect(
      screen.getByRole('button', { name: /remove profiles catalog/i }),
    ).toHaveClass('size-[44px]')
  })

  it('keeps catalog entry rows at mobile touch-target size', async () => {
    const fixture = withManyOnlineEntries(onlineLutSourcesFixture())
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /all 5 luts from profiles catalog/i }),
    )

    expect(
      screen.getByRole('button', { name: /load kodak 2383 rec.709/i }),
    ).toHaveClass('min-h-[52px]')
  })

  it('hints at the expected manifest URL shape when no online sources exist', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.state = {
      resources: [],
      entries: [],
      issues: [],
      activeResourceId: null,
      isLoading: false,
    }
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    expect(
      screen.getByText(/paste a catalog\.json or lumaforge-profiles\.json/i),
    ).toBeInTheDocument()
  })

  it('surfaces a per-resource issue summary inside the resource card', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.state = {
      ...fixture.state,
      issues: [
        {
          code: 'network',
          message:
            'Failed to fetch online profile resource: https://example.com/catalog.json',
          resourceId: 'source-1',
        },
      ],
    }
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    // The raw runtime string (with its URL) is replaced by translated copy.
    const warning = screen.getByText('This source could not be reached.')
    expect(warning).toBeInTheDocument()
    expect(screen.queryByText(/https:\/\//)).not.toBeInTheDocument()
  })

  it('names a failed catalog download with Retry', async () => {
    const fixture = withManyOnlineEntries(onlineLutSourcesFixture())
    fixture.failedEntryId = 'kodak-2383-rec709'
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )
    await userEvent.click(
      screen.getByRole('button', { name: /all 5 luts from profiles catalog/i }),
    )
    const failed = screen.getByRole('button', {
      name: "Couldn't load Kodak 2383 Rec.709. Tap to retry.",
    })
    expect(failed).toHaveTextContent('Retry')
  })

  it('collapses multiple resource issues into one warning with a count', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.state = {
      ...fixture.state,
      issues: [
        {
          code: 'unsupported-entry',
          message: 'Only LUT entries are supported.',
          resourceId: 'source-1',
          entryId: 'a',
        },
        {
          code: 'missing-sha256',
          message: 'Primary asset sha256 is missing.',
          resourceId: 'source-1',
          entryId: 'b',
        },
      ],
    }
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    expect(
      screen.getByText("Some entries aren't supported LUTs."),
    ).toBeInTheDocument()
    expect(screen.getByText('+1 more')).toBeInTheDocument()
  })

  it('activates the catalogs only while the sheet is open', () => {
    const fixture = onlineLutSourcesFixture()
    const { rerender } = render(
      <MobileLooksSheet
        {...baseProps}
        openOn={null}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )
    // Mounted closed is not a visit.
    expect(fixture.activateCatalogs).not.toHaveBeenCalled()

    rerender(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )
    expect(fixture.activateCatalogs).toHaveBeenCalledOnce()
    expect(fixture.activateCatalogs).toHaveBeenCalledWith()

    // A re-render while open asks nothing more.
    rerender(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({
          onlineLutSources: { ...fixture, sourceUrlInput: 'https://' },
        })}
      />,
    )
    expect(fixture.activateCatalogs).toHaveBeenCalledOnce()

    rerender(
      <MobileLooksSheet
        {...baseProps}
        openOn={null}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )
    expect(fixture.activateCatalogs).toHaveBeenCalledOnce()

    // Reopening asks again; activation itself skips a loaded catalog.
    rerender(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )
    expect(fixture.activateCatalogs).toHaveBeenCalledTimes(2)
  })

  it('states a source that has not loaded and one that is loading', () => {
    const fixture = onlineLutSourcesFixture()
    fixture.state = {
      ...fixture.state,
      resources: [
        ...fixture.state.resources,
        {
          id: 'source-2',
          url: 'https://looks.example.com/catalog.json',
          type: 'catalog',
          label: 'Looks catalog',
          fromQuery: false,
        },
      ],
      entries: [],
    }
    fixture.resourceActivation = { 'source-1': 'loading' }
    fixture.catalogActivation = 'loading'
    render(
      <MobileLooksSheet
        {...baseProps}
        look={mobileLookControlsFixture({ onlineLutSources: fixture })}
      />,
    )

    const card = (label: string) =>
      screen
        .getByText(label)
        .closest<HTMLElement>('[data-raw-mobile-lut="source-card"]')!
    expect(within(card('Profiles catalog')).getByText('Loading')).toBeVisible()
    expect(
      within(card('Profiles catalog')).getByRole('button', {
        name: 'Refresh Profiles catalog',
      }),
    ).toBeDisabled()
    expect(within(card('Looks catalog')).getByText('Not loaded')).toBeVisible()
    expect(within(card('Looks catalog')).queryByText('No LUTs')).toBeNull()
  })

  describe('your looks and the applied look', () => {
    const KEPT = '1'.repeat(64)
    const OTHER = '2'.repeat(64)
    const library: LookLibraryView = {
      status: 'ready',
      entries: [
        {
          lookSha256: OTHER,
          title: 'Cool Fade',
          state: 'ok',
          record: { title: 'Cool Fade' } as LookRecord,
          addedAt: 2,
        },
        {
          lookSha256: KEPT,
          title: 'Warm Fade',
          state: 'ok',
          record: { title: 'Warm Fade' } as LookRecord,
          addedAt: 1,
        },
        {
          lookSha256: '3'.repeat(64),
          title: null,
          state: 'damaged',
          issue: 'The source is missing.',
          record: null,
          sourceAvailable: false,
        },
        {
          lookSha256: '4'.repeat(64),
          title: null,
          state: 'needs-newer',
          sourceAvailable: true,
        },
      ],
    }
    const page = (overrides: Partial<LookPageState> = {}): LookPageState => ({
      title: 'Warm Fade',
      standing: 'kept',
      libraryId: KEPT,
      format: 'cube',
      source: {
        kind: 'file',
        format: 'cube',
        filename: 'warm.cube',
        sha256: 'c'.repeat(64),
      },
      lookSha256: KEPT,
      hdrRendition: false,
      ...overrides,
    })

    it('lists the kept looks newest first, opens another on the photo, and names what this build cannot open', async () => {
      const onClose = vi.fn()
      const look = mobileLookControlsFixture({ library, page: page() })
      render(<MobileLooksSheet {...baseProps} onClose={onClose} look={look} />)
      const yours = screen.getByRole('region', { name: 'Your looks' })
      const rows = within(yours).getAllByRole('listitem')
      expect(rows.map((row) => row.textContent)).toEqual([
        'Cool Fade',
        'Warm FadeKept',
        'Unreadable look',
        'Needs a newer LumaForge',
      ])

      await userEvent.click(
        within(yours).getByRole('button', { name: 'Cool Fade' }),
      )
      expect(look.onLookOpen).toHaveBeenCalledWith(OTHER)
      expect(onClose).toHaveBeenCalledOnce()

      await userEvent.click(
        within(yours).getByRole('button', {
          name: 'Remove Unreadable look from your looks',
        }),
      )
      expect(look.onLookRemove).toHaveBeenCalledWith('3'.repeat(64))
    })

    it("opens the applied look's page from its row, and comes back", async () => {
      render(
        <MobileLooksSheet
          {...baseProps}
          look={mobileLookControlsFixture({ library, page: page() })}
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: /^Warm Fade/ }))
      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('data-mobile-looks-view', 'look')
      expect(
        within(dialog).getByRole('heading', { level: 2 }),
      ).toHaveTextContent('Warm Fade')

      await userEvent.click(
        screen.getByRole('button', { name: 'Back to your looks' }),
      )
      expect(dialog).toHaveAttribute('data-mobile-looks-view', 'overview')
    })

    it('lists a candidate first, as not kept, with its page a tap away', async () => {
      render(
        <MobileLooksSheet
          {...baseProps}
          look={mobileLookControlsFixture({
            library,
            page: page({
              title: 'Client Grade',
              standing: 'candidate',
              libraryId: null,
            }),
          })}
        />,
      )
      const [first] = within(
        screen.getByRole('region', { name: 'Your looks' }),
      ).getAllByRole('listitem')
      expect(first).toHaveTextContent('Client GradeNot kept')
      await userEvent.click(within(first).getByRole('button'))
      expect(screen.getByRole('dialog')).toHaveAttribute(
        'data-mobile-looks-view',
        'look',
      )
    })

    it.each([
      { status: 'opening', text: 'Opening your looks…' },
      {
        status: 'unavailable',
        text: 'This browser cannot keep looks; a look you add lasts for this visit.',
      },
      {
        status: 'needs-newer',
        text: 'A newer LumaForge keeps these looks; this one leaves them alone.',
      },
    ] as const)('says when the library is $status', ({ status, text }) => {
      render(
        <MobileLooksSheet
          {...baseProps}
          look={mobileLookControlsFixture({ library: { status } })}
        />,
      )
      expect(screen.getByText(text)).toBeInTheDocument()
    })

    it('opens straight on the page of the applied look, with its facts and actions', async () => {
      const onChangeContract = vi.fn()
      const look = mobileLookControlsFixture({
        library,
        page: page(),
        lookContract: confirmedLookContract({
          ...getLUTColorProfile('sony-sgamut3cine-slog3')!,
          role: 'combined-look-output',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'srgb',
          outputRange: 'full',
        }),
      })
      render(
        <MobileLooksSheet
          {...baseProps}
          openOn="look"
          look={look}
          onChangeContract={onChangeContract}
          onEditRecipe={vi.fn()}
        />,
      )
      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('data-mobile-looks-view', 'look')
      expect(within(dialog).getByText('Kept')).toBeInTheDocument()
      expect(within(dialog).getByTitle('warm.cube')).toBeInTheDocument()
      expect(within(dialog).getByTitle(KEPT)).toHaveTextContent(
        KEPT.slice(0, 12),
      )
      // Kept: nothing to keep.
      expect(within(dialog).queryByRole('button', { name: 'Keep' })).toBeNull()

      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Change LUT contract' }),
      )
      expect(onChangeContract).toHaveBeenCalledOnce()
      await userEvent.click(
        within(dialog).getByRole('button', {
          name: 'Export source and contract',
        }),
      )
      expect(look.onLookExport).toHaveBeenCalledWith(KEPT)
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Remove from your looks' }),
      )
      expect(look.onLookRemove).toHaveBeenCalledWith(KEPT)
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Clear' }),
      )
      expect(look.onLookClear).toHaveBeenCalledOnce()
    })

    it('keeps a candidate from its page, and has nothing to export or remove before', async () => {
      const look = mobileLookControlsFixture({
        library,
        page: page({ standing: 'candidate', libraryId: null }),
      })
      render(<MobileLooksSheet {...baseProps} openOn="look" look={look} />)
      expect(
        screen.queryByRole('button', { name: 'Export source and contract' }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Remove from your looks' }),
      ).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
      expect(look.onLookKeep).toHaveBeenCalledOnce()
    })

    it('holds every look action while an export runs or holds the preview, and says why', () => {
      render(
        <MobileLooksSheet
          {...baseProps}
          openOn="look"
          look={mobileLookControlsFixture({
            library,
            page: page({ standing: 'changed', lookSha256: '9'.repeat(64) }),
            disabled: true,
          })}
        />,
      )
      expect(
        screen.getByText(
          'Looks cannot change while an export runs or holds the preview.',
        ),
      ).toBeInTheDocument()
      for (const name of [
        'Keep changes',
        'Remove from your looks',
        'Clear',
        'Choose LUT contract',
      ])
        expect(screen.getByRole('button', { name })).toBeDisabled()
    })

    it('goes back to the overview when the look it shows is cleared', () => {
      const { rerender } = render(
        <MobileLooksSheet
          {...baseProps}
          openOn="look"
          look={mobileLookControlsFixture({ library, page: page() })}
        />,
      )
      rerender(
        <MobileLooksSheet
          {...baseProps}
          openOn="look"
          look={mobileLookControlsFixture({ library })}
        />,
      )
      expect(screen.getByRole('dialog')).toHaveAttribute(
        'data-mobile-looks-view',
        'overview',
      )
    })
  })
})
