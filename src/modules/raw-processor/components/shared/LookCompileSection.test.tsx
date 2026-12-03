import type { LookFidelityReport } from '@lumaforge/look-compiler'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import type { LookPageState } from '../../services/look/active-look'
import type {
  CardWriteOutcome,
  CompileOrder,
  CompileOutcome,
} from '../../services/look/compile-look'
import { setColorIntent } from '../../state/workflow.atoms'
import {
  testCompiledArtifact,
  testFidelityReport,
  testLookPage,
} from '../../test-support/builders'
import { seedRawToolStore } from '../raw-tool-surface.fixture'
import type { RawToolCommands } from '../RawWorkflowContext'
import { LookCompileSection } from './LookCompileSection'

const page = (kept = true) => testLookPage({ kept })

function report(
  verdict: LookFidelityReport['verdict'],
  p50 = 0.12,
  p95 = 0.48,
  file: {
    labels?: readonly string[]
    options?: LookFidelityReport['target']['options']
  } = {},
): LookFidelityReport {
  return testFidelityReport({ verdict, p50, p95, ...file })
}

const artifact = testCompiledArtifact()

/** Commands whose compiles and card writes the test settles. */
function commands() {
  const cardWrites: Array<(outcome: CardWriteOutcome) => void> = []
  const pending: Array<{
    order: CompileOrder
    signal?: AbortSignal
    resolve: (outcome: CompileOutcome) => void
    reject: (error: Error) => void
  }> = []
  const value = {
    onLookCompile: vi.fn(
      (order: CompileOrder, signal?: AbortSignal) =>
        new Promise<CompileOutcome>((resolve, reject) => {
          pending.push({ order, signal, resolve, reject })
        }),
    ),
    onCompiledTake: vi.fn(),
    onCompiledCardWrite: vi.fn(
      () =>
        new Promise<CardWriteOutcome>((resolve) => {
          cardWrites.push(resolve)
        }),
    ),
  } satisfies Pick<
    RawToolCommands,
    'onLookCompile' | 'onCompiledTake' | 'onCompiledCardWrite'
  >
  /** Settle the newest compile with the outcome built for its order. */
  const settle = async (build: (order: CompileOrder) => CompileOutcome) => {
    const last = pending.at(-1)!
    await act(async () => last.resolve(build(last.order)))
  }
  /** Settle the newest card write. */
  const settleCard = async (outcome: CardWriteOutcome) => {
    const last = cardWrites.at(-1)!
    await act(async () => last(outcome))
  }
  return { value, pending, settle, settleCard }
}

const section = () =>
  document.querySelector<HTMLElement>('[data-raw-look-compile]')!
const action = (name: string) =>
  document.querySelector<HTMLButtonElement>(
    `[data-raw-look-compile-action="${name}"]`,
  )

function renderSection(
  props: {
    page?: LookPageState
    library?: LookLibraryView['status']
    disabled?: boolean
  } = {},
) {
  seedRawToolStore({ lookTitle: 'Warm Fade', activeIntensity: 0.6 })
  const fake = commands()
  const view = render(
    <LookCompileSection
      page={props.page ?? page()}
      library={props.library ?? 'ready'}
      disabled={props.disabled ?? false}
      commands={fake.value}
      density="pointer"
      headingLevel={4}
    />,
  )
  return { ...fake, view }
}

describe('the compile section', () => {
  it.each([
    {
      library: 'ready',
      copy: 'Keep this look to compile it or verify a file against it.',
    },
    // Opening is a moment, not a state to explain.
    {
      library: 'opening',
      copy: 'Keep this look to compile it or verify a file against it.',
    },
    {
      library: 'unavailable',
      copy: 'Compiling needs the look library, which is not open in this browser.',
    },
    {
      library: 'needs-newer',
      copy: 'Compiling needs the look library, which is not open in this browser.',
    },
  ] as const)(
    'compiles no candidate, and says what it needs while the library is $library',
    ({ library, copy }) => {
      renderSection({ page: page(false), library })
      expect(screen.getByText(copy)).toBeTruthy()
      expect(action('compile')).toBeNull()
    },
  )

  it('compiles the kept look at the page strength for the chosen target and options', () => {
    const { value } = renderSection()
    expect(
      screen.getByText(
        'Make a file a camera or Camera Raw applies: this look at 60%. Adjust edits are not in the file.',
      ),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Camera Raw (.xmp)' }))
    fireEvent.click(screen.getByRole('button', { name: '64³' }))
    fireEvent.click(action('compile')!)
    const page_ = page()
    expect(value.onLookCompile).toHaveBeenCalledWith(
      {
        lookSha256: page_.libraryId,
        intensity: 0.6,
        targetId: 'adobe-rgbtable-xmp',
        options: { grid: 64 },
      },
      expect.any(AbortSignal),
    )
    expect(section()).toHaveAttribute('data-raw-look-compile', 'running')
  })

  it('shows the verdict, stats and model before the download, and takes an exact file at once', async () => {
    const { value, settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'compiled',
      report: report('exact'),
      artifact,
      order,
    }))
    expect(section()).toHaveAttribute('data-raw-look-compile', 'compiled')
    expect(
      document.querySelector('[data-compile-verdict="exact"]'),
    ).toHaveTextContent('Exact')
    expect(screen.getByText('ΔE00 p50 0.12 · p95 0.48')).toBeTruthy()
    expect(screen.getByText('Target model: specified')).toBeTruthy()
    const download = screen.getByRole('button', {
      name: 'Download WARMFADE.CUBE',
    })
    fireEvent.click(download)
    expect(value.onCompiledTake).toHaveBeenCalledOnce()
    expect(value.onCompiledTake.mock.calls[0][0]).toMatchObject({ artifact })
  })

  it('says what to know about the file before it is taken, on screen and in the live region', async () => {
    const { settle } = renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Camera Raw (.xmp)' }))
    fireEvent.click(screen.getByRole('button', { name: '64³' }))
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'compiled',
      report: report('close', 0.12, 0.48, {
        options: { grid: 17 },
        labels: ['ideal-capture', 'amount-differs-from-strength'],
      }),
      artifact,
      order,
    }))
    const notes = [
      "The file keeps this look's own 17³ table.",
      "Camera Raw's Amount slider blends differently from this page's strength.",
    ]
    expect(
      Array.from(
        document.querySelectorAll('[data-compile-note]'),
        (note) => note.textContent,
      ),
    ).toEqual(notes)
    expect(
      document.querySelector('[data-raw-look-compile-status]'),
    ).toHaveTextContent(
      [
        'Close.',
        'ΔE00 p50 0.12 · p95 0.48.',
        'Target model: specified.',
        ...notes,
      ].join(' '),
    )
  })

  it('downloads an approximate file only after its confirmation', async () => {
    const { value, settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'compiled',
      report: report('approximate', 1.8, 4.2),
      artifact,
      order,
    }))
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Download approximate WARMFADE.CUBE…',
      }),
    )
    expect(value.onCompiledTake).not.toHaveBeenCalled()
    expect(
      document.querySelector('[data-raw-look-compile-confirm]'),
    ).toHaveTextContent(
      'This file only approximates the look (p95 4.20). Download it anyway?',
    )
    fireEvent.click(action('dismiss')!)
    expect(action('confirm')).toBeNull()

    fireEvent.click(action('download')!)
    fireEvent.click(action('confirm')!)
    expect(value.onCompiledTake).toHaveBeenCalledOnce()
  })

  it('writes a LUMIX file to a card where the browser can, and says what the card holds', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn())
    try {
      const { value, settle, settleCard } = renderSection()
      fireEvent.click(action('compile')!)
      await settle((order) => ({
        kind: 'compiled',
        report: report('exact'),
        artifact,
        order,
      }))
      const status = () =>
        document.querySelector('[data-raw-look-compile-status]')
      const card = () =>
        document.querySelector<HTMLElement>('[data-raw-look-compile-card]')

      fireEvent.click(screen.getByRole('button', { name: 'Write to card…' }))
      expect(value.onCompiledCardWrite).toHaveBeenCalledOnce()
      expect(value.onCompiledCardWrite).toHaveBeenCalledWith(
        expect.objectContaining({ artifact }),
      )
      expect(card()).toHaveAttribute('data-raw-look-compile-card', 'writing')
      expect(action('card')).toBeDisabled()
      await settleCard({
        kind: 'written',
        filename: 'WARMFADE.CUBE',
        written: true,
        dcim: false,
      })
      const written = [
        "Wrote WARMFADE.CUBE to the card's root.",
        "That folder has no DCIM folder; the camera reads looks from the card's root.",
      ].join(' ')
      expect(card()).toHaveTextContent(written)
      expect(status()).toHaveTextContent(written)

      // A dismissed picker says nothing; a refusal says why.
      fireEvent.click(action('card')!)
      await settleCard({ kind: 'cancelled' })
      expect(card()).toBeNull()
      fireEvent.click(action('card')!)
      await settleCard({
        kind: 'refused',
        reason: 'read-back',
        filename: 'WARMBBBB.CUBE',
      })
      expect(card()).toHaveAttribute('data-raw-look-compile-card', 'read-back')
      expect(card()).toHaveTextContent(
        'WARMBBBB.CUBE did not read back from the card as written. Check the card and write again.',
      )

      // A write disables its button, which drops focus (as a browser
      // does); the button takes it back when the write ends.
      action('card')!.focus()
      fireEvent.click(action('card')!)
      expect(action('card')).toBeDisabled()
      action('card')!.blur()
      await settleCard({
        kind: 'written',
        filename: 'WARMFADE.CUBE',
        written: false,
        dcim: true,
      })
      expect(action('card')).toHaveFocus()
      expect(card()).toHaveTextContent('The card already holds WARMFADE.CUBE.')

      // The status goes with the file: another strength drops both.
      act(() => setColorIntent((intent) => ({ ...intent, intensity: 0.4 })))
      expect(card()).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('confirms an approximate file before the card takes it', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn())
    try {
      const { value, settle } = renderSection()
      fireEvent.click(action('compile')!)
      await settle((order) => ({
        kind: 'compiled',
        report: report('approximate', 1.1, 3.2),
        artifact,
        order,
      }))
      fireEvent.click(action('card')!)
      expect(value.onCompiledCardWrite).not.toHaveBeenCalled()
      expect(
        document.querySelector('[data-raw-look-compile-confirm]'),
      ).toHaveTextContent(
        'This file only approximates the look (p95 3.20). Write it to the card anyway?',
      )
      fireEvent.click(screen.getByRole('button', { name: 'Write anyway' }))
      expect(value.onCompiledCardWrite).toHaveBeenCalledOnce()
      expect(value.onCompiledTake).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('offers no card write without a folder picker, nor for a Camera Raw profile, which says where Camera Raw loads it', async () => {
    const { settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'compiled',
      report: report('exact'),
      artifact,
      order,
    }))
    expect(action('card')).toBeNull()
    expect(document.querySelector('[data-raw-look-compile-install]')).toBeNull()

    vi.stubGlobal('showDirectoryPicker', vi.fn())
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Camera Raw (.xmp)' }))
      fireEvent.click(action('compile')!)
      await settle((order) => ({
        kind: 'compiled',
        report: report('close'),
        artifact: testCompiledArtifact({
          filename: 'Warm Fade.xmp',
          delivery: 'camera-raw-profiles',
        }),
        order,
      }))
      expect(action('card')).toBeNull()
      expect(
        document.querySelector('[data-raw-look-compile-install]'),
      ).toHaveTextContent(
        'Camera Raw loads profiles from its Settings folder: /Library/Application Support/Adobe/CameraRaw/Settings on macOS',
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('offers no file for a refused compile, and says why', async () => {
    const { settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'refused',
      reason: 'fidelity',
      message: 'Too far.',
      report: report('refused', 3, 9),
      order,
    }))
    expect(section()).toHaveAttribute('data-raw-look-compile', 'refused')
    expect(
      document.querySelector('[data-compile-verdict="refused"]'),
    ).toBeTruthy()
    expect(action('download')).toBeNull()
    expect(
      screen.getByText(
        'The file would miss the look by more than the target allows, so none is made.',
      ),
    ).toBeTruthy()
  })

  it('drops a result, and cancels a running compile, once the strength or the choice changes', async () => {
    const { pending, settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'compiled',
      report: report('close'),
      artifact,
      order,
    }))
    act(() => setColorIntent((intent) => ({ ...intent, intensity: 0.5 })))
    expect(section()).toHaveAttribute('data-raw-look-compile', 'idle')
    expect(action('download')).toBeNull()

    fireEvent.click(action('compile')!)
    const running = pending.at(-1)!
    fireEvent.click(screen.getByRole('button', { name: 'Camera Raw (.xmp)' }))
    expect(running.signal?.aborted).toBe(true)
    expect(section()).toHaveAttribute('data-raw-look-compile', 'idle')
    // A late answer for the old order changes nothing.
    await act(async () =>
      running.resolve({
        kind: 'compiled',
        report: report('exact'),
        artifact,
        order: running.order,
      }),
    )
    expect(action('download')).toBeNull()
  })

  it('cancels on request, says when the compile itself failed, and holds while looks cannot change', async () => {
    const { pending } = renderSection()
    fireEvent.click(action('compile')!)
    fireEvent.click(action('cancel')!)
    expect(pending[0].signal?.aborted).toBe(true)
    expect(section()).toHaveAttribute('data-raw-look-compile', 'idle')

    fireEvent.click(action('compile')!)
    await act(async () =>
      pending.at(-1)!.reject(new Error("The look compiler's worker stopped.")),
    )
    // Said on screen beside Compile, and in the live region.
    expect(
      screen.getAllByText(
        "The compile stopped: The look compiler's worker stopped.",
      ),
    ).toHaveLength(2)

    const held = renderSection({ disabled: true })
    expect(
      held.view.container.querySelector(
        '[data-raw-look-compile-action="compile"]',
      ),
    ).toBeDisabled()
  })

  it('hands focus to the control that stands for each step, and says each step in one live region', async () => {
    const { settle } = renderSection()
    const status = document.querySelector('[data-raw-look-compile-status]')!
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveTextContent('')

    action('compile')!.focus()
    fireEvent.click(action('compile')!)
    expect(action('cancel')).toHaveFocus()
    expect(status).toHaveTextContent('Measuring against the reference render…')

    await settle((order) => ({
      kind: 'compiled',
      report: report('approximate', 1.8, 4.2),
      artifact,
      order,
    }))
    expect(action('download')).toHaveFocus()
    expect(status).toHaveTextContent(
      'Approximate. ΔE00 p50 1.80 · p95 4.20. Target model: specified.',
    )

    fireEvent.click(action('download')!)
    expect(action('confirm')).toHaveFocus()
    expect(status).toHaveTextContent(
      'This file only approximates the look (p95 4.20). Download it anyway?',
    )
    action('dismiss')!.focus()
    fireEvent.click(action('dismiss')!)
    expect(action('download')).toHaveFocus()

    fireEvent.click(action('download')!)
    fireEvent.click(action('confirm')!)
    expect(action('download')).toHaveFocus()
    // The region is the one the section mounted with.
    expect(document.querySelector('[data-raw-look-compile-status]')).toBe(
      status,
    )
  })

  it('takes no focus as it mounts, wherever the page left it', () => {
    // A tap in Safari, or a dropped look file, leaves focus on the body.
    expect(document.body).toHaveFocus()
    renderSection()
    expect(document.body).toHaveFocus()
  })

  it('hands focus to the targets after a refusal, the next thing to try', async () => {
    const { settle } = renderSection()
    action('compile')!.focus()
    fireEvent.click(action('compile')!)
    await settle((order) => ({
      kind: 'refused',
      reason: 'fidelity',
      message: 'Too far.',
      report: report('refused', 3, 9),
      order,
    }))
    expect(screen.getByRole('button', { name: 'LUMIX (.CUBE)' })).toHaveFocus()
  })

  it.each([
    {
      outcome: 'unsupported-input',
      build: (order: CompileOrder): CompileOutcome => ({
        kind: 'refused',
        reason: 'unsupported-input',
        message: 'No HDR inputs.',
        report: report('refused'),
        order,
      }),
      copy: "This target cannot take this look's contract.",
      retry: false,
    },
    {
      outcome: 'rebuild',
      build: (order: CompileOrder): CompileOutcome => ({
        kind: 'refused',
        reason: 'rebuild',
        message: 'The look SHA-256 differs.',
        report: null,
        order,
      }),
      copy: 'The stored source no longer rebuilds this look.',
      retry: false,
    },
    {
      outcome: 'no library',
      build: (order: CompileOrder): CompileOutcome => ({
        kind: 'unavailable',
        reason: 'library',
        order,
      }),
      copy: 'Compiling needs the look library, which is not open in this browser.',
      retry: true,
    },
    {
      outcome: 'a look the library no longer holds',
      build: (order: CompileOrder): CompileOutcome => ({
        kind: 'unavailable',
        reason: 'missing',
        order,
      }),
      copy: 'The library no longer holds this look.',
      retry: true,
    },
  ])('says why $outcome makes no file', async ({ build, copy, retry }) => {
    const { settle } = renderSection()
    fireEvent.click(action('compile')!)
    await settle(build)
    expect(section()).toHaveAttribute('data-raw-look-compile', 'refused')
    expect(document.querySelector('[data-compile-refusal]')).toHaveTextContent(
      copy,
    )
    expect(action('download')).toBeNull()
    // The library may answer a second time; a refusal of the look will not.
    expect(action('compile') !== null).toBe(retry)
  })
})
