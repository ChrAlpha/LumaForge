import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LookVerification } from '~/lib/looks/look-compile'

import type { LookPageState } from '../../services/look/active-look'
import type {
  VerifyOrder,
  VerifyOutcome,
} from '../../services/look/verify-look-file'
import { testFidelityReport, testLookPage } from '../../test-support/builders'
import { seedRawToolStore } from '../raw-tool-surface.fixture'
import { LookVerifySection } from './LookVerifySection'

const card = new File(['LUT_3D_SIZE 33'], 'WARMFADE.CUBE')

/** Commands whose verifications the test settles. */
function commands() {
  const pending: Array<{
    order: VerifyOrder
    signal?: AbortSignal
    resolve: (outcome: VerifyOutcome) => void
    reject: (error: Error) => void
  }> = []
  const onLookVerify = vi.fn(
    (order: VerifyOrder, signal?: AbortSignal) =>
      new Promise<VerifyOutcome>((resolve, reject) => {
        pending.push({ order, signal, resolve, reject })
      }),
  )
  /** Settle the newest verification with the outcome built for its order. */
  const settle = async (build: (order: VerifyOrder) => VerifyOutcome) => {
    const last = pending.at(-1)!
    await act(async () => last.resolve(build(last.order)))
  }
  return { onLookVerify, pending, settle }
}

const section = () =>
  document.querySelector<HTMLElement>('[data-raw-look-verify]')
const action = (name: string) =>
  document.querySelector<HTMLButtonElement>(
    `[data-raw-look-verify-action="${name}"]`,
  )
const status = () => document.querySelector('[data-raw-look-verify-status]')!

function renderSection(
  props: { page?: LookPageState; disabled?: boolean } = {},
) {
  seedRawToolStore({ lookTitle: 'Warm Fade', activeIntensity: 0.6 })
  const fake = commands()
  const element = (page: LookPageState) => (
    <LookVerifySection
      page={page}
      disabled={props.disabled ?? false}
      commands={fake}
      density="pointer"
      headingLevel={4}
    />
  )
  const view = render(element(props.page ?? testLookPage()))
  return {
    ...fake,
    view,
    showPage: (page: LookPageState) => view.rerender(element(page)),
  }
}

/** Pick `file` as the input the Verify button opens would. */
function pick(file = card) {
  action('pick')!.focus()
  fireEvent.click(action('pick')!)
  fireEvent.change(
    document.querySelector<HTMLInputElement>('[data-raw-look-verify-input]')!,
    { target: { files: [file] } },
  )
}

const recorded = testFidelityReport({
  verdict: 'close',
  sha256: 'a'.repeat(64),
})

function verified(
  order: VerifyOrder,
  ...verifications: LookVerification[]
): VerifyOutcome {
  return {
    kind: 'verified',
    targetId: 'panasonic-lumix-cube',
    verifications,
    order,
  }
}

describe('the verify section', () => {
  it('shows nothing for a candidate, which Compile asks to Keep first', () => {
    renderSection({ page: testLookPage({ kept: false }) })
    expect(section()).toBeNull()
  })

  it('verifies a picked file against the kept look, handing focus to Cancel and back and bringing the answer into view', async () => {
    const scrolled = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrolled
    const { onLookVerify, settle } = renderSection()
    expect(document.body).toHaveFocus()
    pick()
    const page = testLookPage()
    expect(onLookVerify).toHaveBeenCalledWith(
      { lookSha256: page.libraryId, file: card },
      expect.any(AbortSignal),
    )
    expect(section()).toHaveAttribute('data-raw-look-verify', 'running')
    expect(action('cancel')).toHaveFocus()
    expect(status()).toHaveTextContent(
      'Measuring WARMFADE.CUBE against the reference render…',
    )

    await settle((order) =>
      verified(order, {
        recorded: { report: recorded, filename: 'WARMFADE.CUBE' },
        report: testFidelityReport({ verdict: 'close', p50: 0.13 }),
        comparison: { status: 'match', mismatches: [], borderline: [] },
      }),
    )
    expect(section()).toHaveAttribute('data-raw-look-verify', 'verified')
    expect(action('pick')).toHaveFocus()
    // On a phone the answer can land below the fold, under the picker.
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' })
    expect(scrolled.mock.contexts.at(-1)).toContainElement(
      document.querySelector('[data-verify-file]'),
    )
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    expect(document.querySelector('[data-verify-file]')).toHaveTextContent(
      'WARMFADE.CUBE · LUMIX (.CUBE)',
    )
    expect(
      document.querySelector('[data-verify-status="match"]'),
    ).toHaveTextContent(
      'Match It reproduces the report it was taken with.Taken as WARMFADE.CUBE: recorded Close, measured Close.ΔE00 p50 0.13 · p95 0.48Target model: specified',
    )
    expect(status()).toHaveTextContent(
      [
        'WARMFADE.CUBE · LUMIX (.CUBE).',
        'Match.',
        'It reproduces the report it was taken with.',
        'Taken as WARMFADE.CUBE: recorded Close, measured Close.',
        'ΔE00 p50 0.13 · p95 0.48.',
        'Target model: specified.',
      ].join(' '),
    )
  })

  it('names the fields a file no longer reproduces', async () => {
    const { settle } = renderSection()
    pick()
    await settle((order) =>
      verified(order, {
        recorded: { report: recorded, filename: 'WARMFADE.CUBE' },
        report: testFidelityReport({ verdict: 'close', p50: 0.4 }),
        comparison: {
          status: 'mismatch',
          mismatches: ['pipeline.overall.p50', 'pipeline.overall.mean'],
          borderline: [],
        },
      }),
    )
    expect(
      document.querySelector('[data-verify-status="mismatch"]'),
    ).toHaveTextContent('Mismatch')
    expect(document.querySelector('[data-verify-differs]')).toHaveTextContent(
      'Differs: pipeline.overall.p50, pipeline.overall.mean',
    )
    expect(status()).toHaveTextContent(
      'Differs: pipeline.overall.p50, pipeline.overall.mean.',
    )
  })

  it('says a borderline file reproduces its report at the edge of a verdict, with no green mark', async () => {
    const { settle } = renderSection()
    pick()
    await settle((order) =>
      verified(order, {
        recorded: { report: recorded, filename: 'WARMFADE.CUBE' },
        report: testFidelityReport({ verdict: 'close', p95: 0.5 }),
        comparison: {
          status: 'borderline',
          mismatches: [],
          borderline: ['pipeline.overall.p95'],
        },
      }),
    )
    const row = document.querySelector('[data-verify-status="borderline"]')!
    expect(row).toHaveTextContent(
      'Borderline It reproduces the report it was taken with within the tolerance, at the edge of a verdict.',
    )
    expect(row.querySelector('.text-lf-green')).toBeNull()
    expect(document.querySelector('[data-verify-differs]')).toBeNull()
    expect(status()).toHaveTextContent(
      'Borderline. It reproduces the report it was taken with within the tolerance, at the edge of a verdict.',
    )
  })

  it('measures a file never taken from the look afresh, with its verdict', async () => {
    const { settle } = renderSection()
    pick()
    await settle((order) =>
      verified(order, {
        recorded: null,
        report: testFidelityReport({ verdict: 'approximate', p95: 1.32 }),
        comparison: null,
      }),
    )
    expect(
      document.querySelector('[data-verify-status="fresh"]'),
    ).toHaveTextContent(
      'No file with these bytes was taken from this look. Measured afresh at 100%.',
    )
    expect(
      document.querySelector('[data-verify-verdict="approximate"]'),
    ).toHaveTextContent('Approximate')
    expect(status()).toHaveTextContent(
      'Measured afresh at 100%. Approximate. ΔE00 p50 0.12 · p95 1.32.',
    )
  })

  it.each([
    {
      outcome: {
        kind: 'refused',
        reason: 'unrecognized',
        targetId: null,
        message: 'No compile target recognizes this file.',
      },
      copy: 'This is not a LUMIX card file or a Camera Raw profile.',
    },
    {
      outcome: {
        kind: 'refused',
        reason: 'unreadable',
        targetId: 'adobe-rgbtable-xmp',
        message: 'The table MD5 differs.',
      },
      copy: 'This Camera Raw file is damaged or cut short, so it cannot be read.',
    },
    {
      outcome: {
        kind: 'refused',
        reason: 'not-card',
        targetId: 'panasonic-lumix-cube',
        message: 'The LUMIX model requires an unadjusted VLOG base.',
      },
      copy: 'This .cube is not a LUMIX card file, which starts from an unadjusted V-Log photo style.',
    },
    {
      outcome: {
        kind: 'refused',
        reason: 'unsupported-input',
        targetId: 'panasonic-lumix-cube',
        message: 'No HDR inputs.',
      },
      copy: "LUMIX cannot take this look's contract, so the file cannot be measured against it.",
    },
    {
      outcome: {
        kind: 'refused',
        reason: 'rebuild',
        targetId: null,
        message: 'The look SHA-256 differs.',
      },
      copy: 'The stored source no longer rebuilds this look.',
    },
    {
      outcome: { kind: 'unavailable', reason: 'library' },
      copy: 'Verifying needs the look library, which is not open in this browser.',
    },
    {
      outcome: { kind: 'unavailable', reason: 'missing' },
      copy: 'The library no longer holds this look.',
    },
  ] as const)(
    'says why $outcome.reason measures nothing',
    async ({ outcome, copy }) => {
      const { settle } = renderSection()
      pick()
      await settle((order) => ({ ...outcome, order }) as VerifyOutcome)
      expect(section()).toHaveAttribute('data-raw-look-verify', 'refused')
      expect(document.querySelector('[data-verify-refusal]')).toHaveTextContent(
        copy,
      )
      expect(status()).toHaveTextContent(copy)
      expect(action('pick')).toHaveFocus()
    },
  )

  it('says when the verification itself failed, and cancels on request', async () => {
    const { pending } = renderSection()
    pick()
    fireEvent.click(action('cancel')!)
    expect(pending[0].signal?.aborted).toBe(true)
    expect(section()).toHaveAttribute('data-raw-look-verify', 'idle')

    pick()
    await act(async () =>
      pending.at(-1)!.reject(new Error("The look compiler's worker stopped.")),
    )
    expect(
      screen.getAllByText(
        "The verification stopped: The look compiler's worker stopped.",
      ),
    ).toHaveLength(2)
  })

  it('drops a result, and cancels one running, once the page shows another look', async () => {
    const { pending, settle, showPage } = renderSection()
    pick()
    await settle((order) =>
      verified(order, {
        recorded: null,
        report: testFidelityReport(),
        comparison: null,
      }),
    )
    showPage({ ...testLookPage(), libraryId: 'c'.repeat(64) })
    expect(section()).toHaveAttribute('data-raw-look-verify', 'idle')

    pick()
    const running = pending.at(-1)!
    showPage(testLookPage())
    expect(running.signal?.aborted).toBe(true)
    expect(section()).toHaveAttribute('data-raw-look-verify', 'idle')
  })

  it('holds while looks cannot change', () => {
    renderSection({ disabled: true })
    expect(action('pick')).toBeDisabled()
  })
})
