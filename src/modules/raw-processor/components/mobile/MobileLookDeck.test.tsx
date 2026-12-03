import type {
  LUTColorProfile,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import { getLUTColorProfile } from '@lumaforge/luma-color-runtime'
import type { LookRecord } from '@lumaforge/render-engine/manifest'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '~/test/resize-observer'

import type { UseOnlineLutSourcesResult } from '../../hooks/useOnlineLutSources'
import type {
  LookContractState,
  LookPageState,
} from '../../services/look/active-look'
import { displayOutputCases } from '../../services/look/display-output.fixture'
import {
  confirmedLookContract,
  pendingLookContract,
} from '../../services/look/look-contract.fixture'
import { seedRawToolStore } from '../raw-tool-surface.fixture'
import { mobileLookControlsFixture } from './mobile-look-controls.fixture'
import type { MobileLookView } from './mobile-stage-layout'
import type { LookImportArm, MobileLookControls } from './MobileLookDeck'
import { MobileLookDeck } from './MobileLookDeck'

const SHA_KODAK = 'a'.repeat(64)
const SHA_PORTRA = 'b'.repeat(64)

function sourcesFixture(
  overrides: Partial<UseOnlineLutSourcesResult> = {},
): UseOnlineLutSourcesResult {
  const entry = (id: string, title: string, sha256: string) => ({
    id,
    resourceId: 'profiles',
    title,
    family: 'Print Film',
    sourceUrl: `https://profiles.example.com/${id}.json`,
    sourceType: 'catalog-entry' as const,
    catalogUrl: 'https://example.com/catalog.json',
    version: '1.0.0',
    license: 'CC0-1.0',
    cube: { url: `https://profiles.example.com/${id}.cube`, sha256 },
    tags: [],
  })
  return {
    state: {
      resources: [
        {
          id: 'profiles',
          url: 'https://profiles.example.com/catalog.json',
          type: 'catalog',
          label: 'LumaForge Profiles',
          fromQuery: false,
        },
      ],
      entries: [
        entry('kodak', 'Kodak 2383', SHA_KODAK),
        entry('portra', 'Portra 400', SHA_PORTRA),
      ],
      issues: [],
      activeResourceId: null,
      isLoading: false,
    },
    sourceUrlInput: '',
    setSourceUrlInput: vi.fn(),
    addSourceFromInput: vi.fn(),
    refreshSource: vi.fn(),
    removeSource: vi.fn(),
    loadEntry: vi.fn(async () => 'loaded' as const),
    loadingEntryId: null,
    failedEntryId: null,
    entryLoadProgress: null,
    cancelEntryLoad: vi.fn(),
    loadedEntry: null,
    activateCatalogs: vi.fn(),
    resourceActivation: { profiles: 'ready' },
    catalogActivation: 'ready',
    share: { enabled: false, url: '', copy: vi.fn() },
    ...overrides,
  }
}

function look(overrides: Partial<MobileLookControls> = {}): MobileLookControls {
  return mobileLookControlsFixture({
    onlineLutSources: sourcesFixture(),
    ...overrides,
  })
}

/** The page of a candidate file look titled `title`, its bytes hashed `sha256`. */
function pageFor(
  title: string,
  sha256: string,
  overrides: Partial<LookPageState> = {},
): LookPageState {
  return {
    title,
    standing: 'candidate',
    libraryId: null,
    format: 'cube',
    source: {
      kind: 'file',
      format: 'cube',
      filename: `${title}.cube`,
      sha256,
    },
    lookSha256: null,
    hdrRendition: null,
    ...overrides,
  }
}

/** A look applied under `name`, its source hashed `sha256`. */
function applied(
  name: string,
  sha256: string,
  lookContract: LookContractState | null = null,
  overrides: Partial<MobileLookControls> = {},
) {
  return look({
    page: pageFor(name, sha256),
    strength: { available: true, reason: null },
    lookContract,
    ...overrides,
  })
}

/** The open tile of the applied look, named for the page it opens. */
const pageOf = (title: string) => `Open the page of ${title}`

const confirmedDisplayLook = {
  ...getLUTColorProfile('sony-sgamut3cine-slog3')!,
  role: 'combined-look-output' as const,
  outputGamut: 'srgb-rec709' as const,
  outputTransfer: 'srgb' as const,
  outputRange: 'full' as const,
}
const confirmed = (profile: LUTColorProfile = confirmedDisplayLook) =>
  confirmedLookContract(profile)
const recommended = (profile: LUTColorProfile | undefined) =>
  pendingLookContract({ kind: 'recommended', recommendations: [profile!] })
/** A look whose contract is in force, as the contract states it. */
const inForce = (contract: StoredLUTContractSelection): LookContractState => ({
  sourceKey: 'a'.repeat(64),
  contract,
  declared: { kind: 'unknown' },
  suggestions: [],
  fixed: false,
})

interface Handlers {
  onOpenLooks?: (view: 'overview' | 'look') => void
  onViewChange?: (view: MobileLookView) => void
  initialView?: MobileLookView
}

/**
 * The deck under a parent that owns its view and the import it waits on, as
 * the chrome does; `hidden` unmounts the deck as a busy pipeline does.
 */
function DeckHarness(
  props: Handlers & { controls: MobileLookControls; hidden?: boolean },
) {
  const [view, setView] = useState<MobileLookView>(props.initialView ?? 'strip')
  const importArm = useRef<LookImportArm | null>(null)
  if (props.hidden) return null
  return (
    <MobileLookDeck
      look={props.controls}
      onOpenLooks={props.onOpenLooks ?? vi.fn()}
      view={view}
      onViewChange={(next) => {
        props.onViewChange?.(next)
        setView(next)
      }}
      importArm={importArm}
    />
  )
}

function renderDeck(
  controls: MobileLookControls = look(),
  handlers: Handlers = {},
) {
  const utils = render(<DeckHarness controls={controls} {...handlers} />)
  return {
    ...utils,
    rerenderDeck: (next: MobileLookControls, hidden = false) =>
      utils.rerender(
        <DeckHarness controls={next} hidden={hidden} {...handlers} />,
      ),
  }
}

const tile = (name: string | RegExp) =>
  within(screen.getByRole('group', { name: 'Looks' })).getByRole('button', {
    name,
  })
const strength = () => screen.getByRole('slider', { name: 'Strength' })
const importCube = (container: HTMLElement, name: string) => {
  const file = new File(['LUT_3D_SIZE 2'], name)
  fireEvent.change(
    container.querySelector<HTMLInputElement>(
      'input[type="file"][accept=".cube,.xmp,.json"]',
    )!,
    { target: { files: [file] } },
  )
  return file
}

describe('mobileLookDeck', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
    // The Strength slider (Radix) measures its thumb.
    stubResizeObserver()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([
    { stage: 'photo' as const, copy: 'No look · tone and color only' },
    {
      stage: 'scene' as const,
      copy: 'No look · the reference scene as decoded',
    },
    {
      stage: 'no-scene' as const,
      copy: 'No look · choose one for the RAW you open',
    },
  ])('names what the $stage shows without a look', ({ stage, copy }) => {
    renderDeck(look({ stage }))
    expect(
      document.querySelector('[data-look-footer="no-look"]'),
    ).toHaveTextContent(copy)
  })

  it('shows the Original applied without a look, and leaves catalog activation to the chrome', async () => {
    const sources = sourcesFixture()
    const onOpenLooks = vi.fn()
    renderDeck(look({ onlineLutSources: sources }), { onOpenLooks })
    expect(tile('Original')).toHaveAttribute('aria-pressed', 'true')
    expect(tile('Kodak 2383')).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.getByText('No look · tone and color only'),
    ).toBeInTheDocument()
    // Mounting the deck is not seeing it: it may be leaving, or collapsed.
    expect(sources.activateCatalogs).not.toHaveBeenCalled()

    // The footer leads to the user's looks and the catalogs.
    await userEvent.click(screen.getByRole('button', { name: 'Looks' }))
    expect(onOpenLooks).toHaveBeenCalledWith('overview')
  })

  it.each([
    {
      look: 'a catalog look, by its cube hash',
      controls: () => applied('Portra 400', SHA_PORTRA),
      tile: pageOf('Portra 400'),
    },
    {
      // A direct .cube URL declares no hash: the LUT sources record which
      // load produced the applied hash, for every surface and remount.
      look: 'a hashless direct .cube, by the load the sources recorded',
      controls: () => {
        const sources = sourcesFixture()
        sources.state.entries.push({
          id: 'direct',
          resourceId: 'profiles',
          title: 'direct.cube',
          sourceUrl: 'https://example.com/direct.cube',
          sourceType: 'direct-cube',
          cube: { url: 'https://example.com/direct.cube', sha256: '' },
          tags: [],
        })
        sources.loadedEntry = { entryId: 'direct', sha256: 'd'.repeat(64) }
        return applied('Direct', 'd'.repeat(64), null, {
          onlineLutSources: sources,
        })
      },
      tile: pageOf('direct.cube'),
    },
    {
      look: 'a candidate no other tile stands for, by its title',
      controls: () => applied('Client Look', 'c'.repeat(64)),
      tile: pageOf('Client Look'),
    },
    {
      look: 'a library look, over the catalog entry it came from',
      controls: () =>
        applied('Kodak 2383', SHA_KODAK, null, {
          page: pageFor('Kodak 2383', SHA_KODAK, {
            standing: 'kept',
            libraryId: '1'.repeat(64),
            lookSha256: '1'.repeat(64),
          }),
          library: {
            status: 'ready',
            entries: [
              {
                lookSha256: '1'.repeat(64),
                title: 'Kodak 2383',
                state: 'ok',
                record: { title: 'Kodak 2383' } as LookRecord,
                addedAt: 0,
              },
            ],
          },
        }),
      tile: pageOf('Kodak 2383'),
    },
  ])('rings the tile of $look', ({ controls, tile: name }) => {
    renderDeck(controls())
    expect(tile(name)).toHaveAttribute('aria-pressed', 'true')
    expect(tile('Original')).toHaveAttribute('aria-pressed', 'false')
    // One tile reads as applied.
    expect(
      screen
        .getAllByRole('button', { pressed: true })
        .filter((button) => button.dataset.mobileLookTile !== undefined),
    ).toHaveLength(1)
  })

  it.each([
    {
      contract: 'still open',
      resolution: pendingLookContract({ kind: 'unknown' }),
      reason: null,
      flagged: true,
    },
    {
      contract: 'confirmed but left out of the preview',
      resolution: confirmed(),
      reason: 'lut-output-transfer-linear',
      flagged: true,
    },
    {
      contract: 'confirmed and drawn',
      resolution: confirmed(),
      reason: null,
      flagged: false,
    },
  ] as const)(
    'flags the applied tile while its contract is $contract: $flagged',
    ({ resolution, reason, flagged }) => {
      renderDeck(
        applied('Kodak 2383', SHA_KODAK, resolution, {
          previewLookReason: reason,
        }),
      )
      const flag = within(tile(pageOf('Kodak 2383'))).queryByText(
        'Needs its color contract',
      )
      expect(Boolean(flag)).toBe(flagged)
    },
  )

  it("loads a tapped look, and opens the applied look's page from its tile", async () => {
    const sources = sourcesFixture()
    const onOpenLooks = vi.fn()
    renderDeck(
      applied('Kodak 2383', SHA_KODAK, null, { onlineLutSources: sources }),
      { onOpenLooks },
    )
    await userEvent.click(tile(pageOf('Kodak 2383')))
    expect(onOpenLooks).toHaveBeenCalledWith('look')
    expect(sources.loadEntry).not.toHaveBeenCalled()

    await userEvent.click(tile('Portra 400'))
    await waitFor(() =>
      expect(sources.loadEntry).toHaveBeenCalledWith('portra'),
    )
  })

  it('opens a kept look from Your looks on the photo, its tile loading until it lands', async () => {
    let land = () => {}
    const onLookOpen = vi.fn(
      () => new Promise<void>((resolve) => (land = resolve)),
    )
    renderDeck(
      look({
        onLookOpen,
        library: {
          status: 'ready',
          entries: [
            {
              lookSha256: '7'.repeat(64),
              title: 'Warm Fade',
              state: 'ok',
              record: { title: 'Warm Fade' } as LookRecord,
              addedAt: 0,
            },
          ],
        },
      }),
    )
    const kept = within(
      screen.getByRole('group', { name: 'Your looks' }),
    ).getByRole('button', { name: 'Warm Fade' })
    await userEvent.click(kept)
    expect(onLookOpen).toHaveBeenCalledWith('7'.repeat(64))
    expect(kept).toHaveAttribute('data-state', 'loading')
    await act(async () => land())
    expect(kept).toHaveAttribute('data-state', 'idle')
  })

  it.each([
    {
      standing: 'a candidate whose contract resolves',
      page: { lookSha256: '1'.repeat(64) },
      library: 'ready',
      keep: 'Keep',
    },
    {
      standing: 'a library look under a contract on trial',
      page: {
        standing: 'changed',
        libraryId: '2'.repeat(64),
        lookSha256: '1'.repeat(64),
      },
      library: 'ready',
      keep: 'Keep changes',
    },
    {
      standing: 'a kept look',
      page: {
        standing: 'kept',
        libraryId: '1'.repeat(64),
        lookSha256: '1'.repeat(64),
      },
      library: 'ready',
      keep: null,
    },
    {
      standing: 'a candidate the library cannot store',
      page: { lookSha256: '1'.repeat(64) },
      library: 'unavailable',
      keep: null,
    },
  ] as const)(
    'offers Keep in the footer for $standing: $keep',
    async ({ page, library, keep }) => {
      const controls = applied('Film', SHA_KODAK, confirmed(), {
        page: pageFor('Film', SHA_KODAK, page),
        library:
          library === 'ready'
            ? { status: 'ready', entries: [] }
            : { status: 'unavailable' },
      })
      renderDeck(controls)
      const footer = within(
        document.querySelector<HTMLElement>('[data-mobile-look-footer]')!,
      )
      if (!keep) {
        expect(footer.queryByRole('button', { name: /^keep/i })).toBeNull()
        return
      }
      await userEvent.click(footer.getByRole('button', { name: keep }))
      expect(controls.onLookKeep).toHaveBeenCalledOnce()
    },
  )

  it('offers no Keep while the contract still needs a choice', () => {
    renderDeck(
      applied('Film', SHA_KODAK, pendingLookContract({ kind: 'unknown' })),
    )
    expect(screen.queryByRole('button', { name: /^keep/i })).toBeNull()
  })

  it('replaces a look still loading with the newly tapped one, and cancels it from its own tile', async () => {
    const sources = sourcesFixture({ loadingEntryId: 'kodak' })
    renderDeck(look({ onlineLutSources: sources }))

    await userEvent.click(tile('Portra 400'))
    expect(sources.cancelEntryLoad).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(sources.loadEntry).toHaveBeenCalledWith('portra'),
    )
    expect(sources.loadEntry).not.toHaveBeenCalledWith('kodak')

    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel download of Kodak 2383' }),
    )
    expect(sources.cancelEntryLoad).toHaveBeenCalledTimes(2)
    expect(sources.loadEntry).toHaveBeenCalledOnce()
  })

  it.each(displayOutputCases)(
    'shows the $kind $gamut/$transfer in the Look footer',
    ({ contract, label }) => {
      renderDeck(applied('Print.cube', SHA_KODAK, inForce(contract)))
      const button = screen.getByRole('button', {
        name: /^Edit color contract for/,
      })
      expect(button).toHaveTextContent(`→ ${label}`)
      expect(button).toHaveAccessibleName(
        `Edit color contract for ${button.textContent}`,
      )
    },
  )

  it('lets a new recipe dismiss a failed load, as choosing a look does', async () => {
    const sources = sourcesFixture({ failedEntryId: 'portra' })
    renderDeck(
      look({
        onlineLutSources: sources,
        onRecipeStart: vi.fn(async () => false),
      }),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      "Couldn't load Portra 400.",
    )
    await userEvent.click(tile('New recipe'))
    expect(screen.queryByText("Couldn't load Portra 400.")).toBeNull()
  })

  it('names a failed load in the footer and retries from it or the tile', async () => {
    const sources = sourcesFixture({ failedEntryId: 'portra' })
    renderDeck(look({ onlineLutSources: sources }))
    const footer = screen.getByRole('status')
    expect(footer).toHaveTextContent("Couldn't load Portra 400.")

    await userEvent.click(within(footer).getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(sources.loadEntry).toHaveBeenCalledWith('portra'),
    )

    vi.mocked(sources.loadEntry).mockClear()
    await userEvent.click(
      screen.getByRole('button', {
        name: "Couldn't load Portra 400. Tap to retry.",
      }),
    )
    await waitFor(() =>
      expect(sources.loadEntry).toHaveBeenCalledWith('portra'),
    )
  })

  it('clears the look from the Original tile and stops a look on its way', async () => {
    const sources = sourcesFixture()
    const controls = applied('Kodak 2383', SHA_KODAK, null, {
      onlineLutSources: sources,
    })
    renderDeck(controls)
    await userEvent.click(tile('Original'))
    expect(sources.cancelEntryLoad).toHaveBeenCalledOnce()
    expect(controls.onLookClear).toHaveBeenCalledOnce()
  })

  it('imports a .cube from its tile and stops a look on its way', async () => {
    const sources = sourcesFixture()
    const controls = look({ onlineLutSources: sources })
    const { container } = renderDeck(controls)
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"][accept=".cube,.xmp,.json"]',
    )!
    const pick = vi.spyOn(input, 'click')
    await userEvent.click(tile('Import look'))
    expect(pick).toHaveBeenCalledOnce()

    const file = importCube(container, 'mine.cube')
    expect(controls.onLookLoad).toHaveBeenCalledWith([file])
    expect(sources.cancelEntryLoad).toHaveBeenCalled()
  })

  it('holds every tile while the pipeline is busy', () => {
    renderDeck(look({ disabled: true }))
    for (const name of ['Original', 'Kodak 2383', 'Import look']) {
      expect(tile(name)).toBeDisabled()
    }
  })

  it('keeps Strength off without a look and says why when it is pressed', () => {
    vi.useFakeTimers()
    const { container } = renderDeck()
    const reason = 'Choose a look to set its strength'
    expect(strength()).toHaveAttribute('data-disabled')
    expect(strength()).toHaveAccessibleDescription(reason)

    fireEvent.pointerDown(
      container.querySelector('[data-strength-blocked-catcher]')!,
    )
    expect(
      container.querySelector('[data-mobile-look-footer]'),
    ).toHaveTextContent(reason)
    act(() => {
      vi.advanceTimersByTime(2500)
    })
    expect(
      screen.getByText('No look · tone and color only'),
    ).toBeInTheDocument()
  })

  it('keeps Strength off for a look waiting for its contract, and says so', () => {
    const { container } = renderDeck(
      applied(
        'Client Look',
        'c'.repeat(64),
        pendingLookContract({ kind: 'unknown' }),
        {
          strength: { available: false, reason: 'look-contract' },
        },
      ),
    )
    const reason = 'Choose a contract this look can use to set its strength'
    expect(strength()).toHaveAttribute('data-disabled')
    expect(strength()).toHaveAccessibleDescription(reason)
    fireEvent.pointerDown(
      container.querySelector('[data-strength-blocked-catcher]')!,
    )
    expect(
      container.querySelector('[data-mobile-look-footer]'),
    ).toHaveTextContent(reason)
  })

  it('sets a continuous strength from the stored one, and follows the store', () => {
    seedRawToolStore({ lookTitle: 'Kodak 2383', activeIntensity: 0.62 })
    const controls = applied('Kodak 2383', SHA_KODAK)
    renderDeck(controls)
    expect(strength()).toHaveAttribute('aria-valuenow', '62')

    // Arrows step 1%, Shift+arrows 10%.
    fireEvent.keyDown(strength(), { key: 'ArrowRight' })
    expect(controls.onIntensityChange).toHaveBeenLastCalledWith(0.63)
    fireEvent.keyDown(strength(), { key: 'ArrowLeft', shiftKey: true })
    expect(controls.onIntensityChange).toHaveBeenLastCalledWith(0.52)
    // Away from Standard the value is the reset.
    fireEvent.click(screen.getByRole('button', { name: 'Reset Strength' }))
    expect(controls.onIntensityChange).toHaveBeenLastCalledWith(0.7)

    // The row follows the stored strength without the deck rendering again.
    seedRawToolStore({ lookTitle: 'Kodak 2383', activeIntensity: 0 })
    expect(strength()).toHaveAttribute('aria-valuetext', 'Off')
  })

  it('takes the Adjust focus while Strength scrubs, dimming the strip and the footer', () => {
    const onScrubChange = vi.fn()
    const { container } = render(
      <MobileLookDeck
        importArm={{ current: null }}
        look={applied('Kodak 2383', SHA_KODAK)}
        onOpenLooks={vi.fn()}
        view="strip"
        onViewChange={vi.fn()}
        onScrubChange={onScrubChange}
      />,
    )
    const row = strength().closest('[data-testid="adjust-slider-row-scrub"]')!
    fireEvent.pointerDown(row, { pointerType: 'mouse', isPrimary: true })
    expect(onScrubChange).toHaveBeenLastCalledWith({ kind: 'strength' })
    const dimmed = container.querySelectorAll('[data-sibling-scrubbing]')
    expect(dimmed).toHaveLength(2)
    expect(dimmed[0]).toContainElement(
      screen.getByRole('group', { name: 'Looks' }),
    )
    expect(dimmed[1]).toContainElement(
      container.querySelector<HTMLElement>('[data-mobile-look-footer]'),
    )

    fireEvent.pointerUp(row)
    expect(onScrubChange).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('[data-sibling-scrubbing]')).toBeNull()
  })

  it('offers a recommended contract as a one-tap Apply, described as not yet drawn', async () => {
    const controls = applied('SLog3 Look', 'd'.repeat(64), null, {
      lookContract: recommended(confirmedDisplayLook),
      previewLookReason: 'lut-input-unconfirmed',
    })
    const onViewChange = vi.fn()
    renderDeck(controls, { onViewChange })
    const recommendation = screen.getByRole('button', {
      name: `Recommended: ${confirmedDisplayLook.label}`,
    })
    expect(recommendation).toHaveAccessibleDescription(
      'Not in preview · confirm the LUT input',
    )
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))
    expect(controls.onLookContractTry).toHaveBeenCalledWith(
      confirmedDisplayLook,
    )

    await userEvent.click(recommendation)
    expect(onViewChange).toHaveBeenLastCalledWith('contract')
    expect(
      screen.getByRole('region', { name: 'SLog3 Look: input' }),
    ).toBeInTheDocument()
  })

  it.each([
    {
      reason: 'lut-output-transfer-linear',
      resolution: confirmed({
        ...confirmedDisplayLook,
        role: 'technical-output',
        outputGamut: 'rec2020',
        outputTransfer: 'linear',
      }),
      text: 'Not in preview · linear LUT output not supported',
      side: 'output',
    },
    {
      reason: 'lut-input-unconfirmed',
      resolution: pendingLookContract({ kind: 'unknown' }),
      text: 'Not in preview · confirm the LUT input',
      side: 'input',
    },
  ] as const)(
    'says the preview leaves the look out ($reason) and opens that side of the contract',
    async ({ reason, resolution, text, side }) => {
      const controls = applied('Look', 'e'.repeat(64), resolution, {
        previewLookReason: reason,
      })
      const onViewChange = vi.fn()
      renderDeck(controls, { onViewChange })
      // The look stays selected at its strength; only the preview drops it.
      expect(controls.onLookClear).not.toHaveBeenCalled()
      expect(strength()).not.toHaveAttribute('data-disabled')

      await userEvent.click(screen.getByRole('button', { name: text }))
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
      expect(
        screen.getByRole('region', { name: `Look: ${side}` }),
      ).toBeInTheDocument()
    },
  )

  describe('inline contract view', () => {
    const unknownFile = () =>
      look({
        page: pageFor('Client Look', 'c'.repeat(64)),
        strength: { available: false, reason: 'look-contract' },
        lookContract: pendingLookContract({ kind: 'unknown' }),
      })
    const chooseContract = () =>
      screen.getByRole('button', { name: /choose what this lut expects/i })
    const choose = async (search: string, option: string) => {
      await userEvent.type(screen.getByLabelText('Search LUT contract'), search)
      await userEvent.click(screen.getByRole('button', { name: option }))
    }
    const vLogInput = 'Use Panasonic V-Gamut / V-Log as LUT input'
    /** Settles the pending import a test started. */
    let settle: (outcome: string) => void
    const pendingImport = () =>
      vi.fn(() => new Promise<string>((resolve) => (settle = resolve)))

    it('chooses input then output inside the deck, keeping focus on a control at every step', async () => {
      const controls = unknownFile()
      const onViewChange = vi.fn()
      renderDeck(controls, { onViewChange })

      await userEvent.click(chooseContract())
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
      expect(
        screen.getByRole('region', { name: 'Client Look: input' }),
      ).toHaveTextContent('1 / 2')
      // No sheet: the contract lives in the deck, with the photo in view.
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Back to looks' }),
      ).toHaveFocus()

      await choose('panasonic', vLogInput)
      const output = screen.getByRole('region', { name: 'Client Look: output' })
      expect(output).toHaveTextContent('2 / 2')
      expect(output).toHaveTextContent('Input: Panasonic V-Gamut / V-Log')
      expect(
        screen.getByRole('button', { name: 'Back to input' }),
      ).toHaveFocus()

      // Back from the output goes to the input, not out of the editor.
      await userEvent.click(
        screen.getByRole('button', { name: 'Back to input' }),
      )
      expect(
        screen.getByRole('region', { name: 'Client Look: input' }),
      ).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: vLogInput }))

      await choose('display srgb', 'Use Display sRGB as LUT output')
      expect(controls.onLookContractTry).toHaveBeenCalledWith(
        expect.objectContaining({
          inputGamut: 'v-gamut',
          inputTransfer: 'v-log',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'srgb',
          outputRange: 'full',
        }),
      )
      expect(onViewChange).toHaveBeenLastCalledWith('strip')
      expect(screen.getByRole('group', { name: 'Looks' })).toBeInTheDocument()
      expect(chooseContract()).toHaveFocus()
    })

    it('applies a complete recommendation in one tap and returns to the strip', async () => {
      const controls = applied('SLog3 Look', 'd'.repeat(64), null, {
        lookContract: recommended(confirmedDisplayLook),
      })
      const onViewChange = vi.fn()
      renderDeck(controls, { onViewChange, initialView: 'contract' })

      const chips = screen.getByRole('group', { name: 'Recommended input' })
      await userEvent.click(within(chips).getByRole('button'))
      expect(controls.onLookContractTry).toHaveBeenCalledWith(
        confirmedDisplayLook,
      )
      expect(onViewChange).toHaveBeenLastCalledWith('strip')
    })

    it.each([
      {
        start: 'drafts an input-only recommendation and moves on',
        resolution: recommended(getLUTColorProfile('panasonic-vgamut-vlog')),
        tapInput: true,
      },
      {
        start: 'starts there when only the output is missing',
        resolution: confirmed(getLUTColorProfile('panasonic-vgamut-vlog')!),
        tapInput: false,
      },
    ])(
      'asks for the output once the input is known: $start',
      async ({ resolution, tapInput }) => {
        const controls = applied('VLog Look', 'e'.repeat(64), resolution)
        renderDeck(controls, { initialView: 'contract' })
        if (tapInput) {
          await userEvent.click(screen.getByRole('button', { name: vLogInput }))
        }
        expect(controls.onLookContractTry).not.toHaveBeenCalled()
        expect(
          screen.getByRole('region', { name: 'VLog Look: output' }),
        ).toHaveTextContent('Input: Panasonic V-Gamut / V-Log')
      },
    )

    it('opens the contract by itself once an import nothing resolved lands', () => {
      const onViewChange = vi.fn()
      const { container, rerenderDeck } = renderDeck(look(), { onViewChange })
      importCube(container, 'client.cube')
      expect(onViewChange).not.toHaveBeenCalled()

      // The session reports the imported LUT, its contract unknown.
      rerenderDeck(unknownFile())
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
      expect(
        screen.getByRole('region', { name: 'Client Look: input' }),
      ).toBeInTheDocument()
    })

    it('still opens the contract when the imported LUT lands before the import settles', async () => {
      const onLookLoad = pendingImport()
      const onViewChange = vi.fn()
      const { container, rerenderDeck } = renderDeck(look({ onLookLoad }), {
        onViewChange,
      })
      importCube(container, 'client.cube')
      rerenderDeck({ ...unknownFile(), onLookLoad })
      await act(async () => settle('loaded'))
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
    })

    it('still opens the contract when the deck went away while the imported LUT landed', async () => {
      // An import made while a RAW still decodes lands across the busy
      // pipeline, which hides and unmounts the deck.
      const onLookLoad = pendingImport()
      const onViewChange = vi.fn()
      const { container, rerenderDeck } = renderDeck(look({ onLookLoad }), {
        onViewChange,
      })
      importCube(container, 'client.cube')
      await act(async () => settle('loaded'))
      rerenderDeck({ ...unknownFile(), onLookLoad }, true)
      rerenderDeck({ ...unknownFile(), onLookLoad })
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
    })

    it('still opens the contract when the import settles before the page reports the LUT', async () => {
      // A render under way when the import lands carries the page a commit
      // after the settle.
      const onLookLoad = pendingImport()
      const onViewChange = vi.fn()
      const { container, rerenderDeck } = renderDeck(look({ onLookLoad }), {
        onViewChange,
      })
      importCube(container, 'client.cube')
      await act(async () => settle('loaded'))
      expect(onViewChange).not.toHaveBeenCalledWith('contract')
      rerenderDeck({ ...unknownFile(), onLookLoad })
      expect(onViewChange).toHaveBeenLastCalledWith('contract')
    })

    it.each([
      { order: 'settled first', settleFirst: true },
      { order: 'reported first', settleFirst: false },
    ])(
      'opens nothing for the look already applied imported again, $order, nor for a later look',
      async ({ settleFirst }) => {
        const onLookLoad = pendingImport()
        const onViewChange = vi.fn()
        const pending = { ...unknownFile(), onLookLoad }
        const { container, rerenderDeck } = renderDeck(pending, {
          onViewChange,
          initialView: 'strip',
        })
        importCube(container, 'client.cube')
        // The same look lands again: a new page with the same identity.
        const again = { ...pending, page: { ...pending.page! } }
        if (settleFirst) await act(async () => settle('loaded'))
        rerenderDeck(again)
        if (!settleFirst) await act(async () => settle('loaded'))
        expect(onViewChange).not.toHaveBeenCalledWith('contract')

        // The import is over: a look landing later from elsewhere opens
        // nothing by surprise.
        rerenderDeck({
          ...look({
            page: pageFor('Other Look', 'f'.repeat(64)),
            lookContract: pendingLookContract({ kind: 'unknown' }),
          }),
          onLookLoad,
        })
        expect(onViewChange).not.toHaveBeenCalledWith('contract')
      },
    )

    it.each([
      {
        after: 'an import that failed',
        disarm: async () => {
          // The parse fails: nothing new is applied.
          await act(async () => settle('failed'))
        },
        lands: () => unknownFile(),
      },
      {
        after: 'a strip tile tapped since',
        disarm: () => userEvent.click(tile('Kodak 2383')),
        lands: () => unknownFile(),
      },
      {
        after: 'an import whose contract resolved',
        disarm: async () => {},
        lands: () => applied('Display', '1'.repeat(64), confirmed()),
      },
    ])('leaves the strip alone after $after', async ({ disarm, lands }) => {
      const onViewChange = vi.fn()
      const onLookLoad = pendingImport()
      const { container, rerenderDeck } = renderDeck(look({ onLookLoad }), {
        onViewChange,
      })
      importCube(container, 'client.cube')
      await disarm()

      rerenderDeck(lands())
      expect(onViewChange).not.toHaveBeenCalledWith('contract')
    })

    it('falls back to the strip when the look goes away', () => {
      const onViewChange = vi.fn()
      const { rerenderDeck } = renderDeck(unknownFile(), {
        onViewChange,
        initialView: 'contract',
      })
      expect(
        screen.getByRole('region', { name: 'Client Look: input' }),
      ).toBeInTheDocument()
      rerenderDeck(look())
      expect(onViewChange).toHaveBeenLastCalledWith('strip')
      expect(screen.getByRole('group', { name: 'Looks' })).toBeInTheDocument()
    })
  })
})
