import type {
  CpuPreviewFrame,
  ReferenceFrameHeader,
} from '@lumaforge/render-engine/preview'
import { REFERENCE_FRAME_SCHEMA } from '@lumaforge/render-engine/preview'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ReferenceRender } from '../hooks/useReferenceRender'
import {
  DEFAULT_COLOR_INTENT,
  setActiveLook,
  setColorIntent,
} from '../state/workflow.atoms'
import { testActiveLook } from '../test-support/builders'
import { ReferenceRenderProvider } from './ReferenceRenderContext'
import { ReferenceRenderStage } from './ReferenceRenderStage'

const reference = vi.hoisted(() => ({
  current: { status: 'loading' } as ReferenceRender,
  calls: [] as Array<{ look: unknown; intensity: number; enabled: boolean }>,
}))

vi.mock('../hooks/useReferenceRender', () => ({
  useReferenceRender: (input: {
    look: unknown
    intensity: number
    enabled: boolean
  }) => {
    reference.calls.push(input)
    return input.enabled ? reference.current : null
  },
}))
vi.mock('./CompareSplitHandle', () => ({
  CompareSplitHandle: (props: { label?: string }) => (
    <div data-testid="split-handle" aria-label={props.label} />
  ),
}))

const header: ReferenceFrameHeader = {
  schema: REFERENCE_FRAME_SCHEMA,
  width: 4,
  height: 3,
  raw_render_exposure: { ev: 0.55, multiplier: 1.46, source: 'dng-baseline' },
  source: {
    fixture: 'raw-pixls-example-dng',
    filename: 'example.dng',
    sha256: 'c'.repeat(64),
    license: 'CC0/public-domain declaration',
    url: 'https://raw.pixls.us/data/example.dng',
    device: 'Google Pixel 8 Pro',
  },
  decode: { stage: 'quick', max_output_pixels: 600_000 },
  frame_sha256: 'd'.repeat(64),
}

const frame = (): CpuPreviewFrame => ({
  requestId: 1,
  sourceId: header.frame_sha256,
  rgba: new Uint8ClampedArray(4 * 3 * 4),
  width: 4,
  height: 3,
})

/** The stage under its owner, with the split shown where the surface allows one. */
function stage(
  viewMode: 'compare' | 'processed' | 'original' = 'compare',
  splitAllowed = true,
) {
  return render(
    <ReferenceRenderProvider photoOpen={false} photoLoading={false}>
      <ReferenceRenderStage
        viewMode={viewMode}
        splitShown={viewMode === 'compare' && splitAllowed}
        split={0.3}
        onSplitChange={vi.fn()}
        disabled={false}
      />
    </ReferenceRenderProvider>,
  )
}

const track = () =>
  document.querySelector<HTMLElement>('[data-raw-compare-track="image"]')

afterEach(() => {
  cleanup()
  reference.current = { status: 'loading' }
  reference.calls.length = 0
  setActiveLook(null)
  setColorIntent(DEFAULT_COLOR_INTENT)
})

describe('referenceRenderStage', () => {
  it('draws the active look at the stored strength', () => {
    const active = testActiveLook({ title: 'Warm Fade' })
    setActiveLook(active)
    setColorIntent((intent) => ({ ...intent, intensity: 0.4 }))
    stage()

    expect(reference.calls.at(-1)).toEqual({
      look: active.state.kind === 'look' ? active.state.look : null,
      intensity: 0.4,
      enabled: true,
    })
  })

  it('draws no look for a look that waits for its contract', () => {
    setActiveLook(testActiveLook({ contract: null }))
    stage()

    expect(reference.calls.at(-1)!.look).toBeNull()
  })

  it('shows nothing while the frame loads, and says so when it cannot load', () => {
    const { unmount } = stage()
    expect(track()).toBeNull()
    unmount()

    reference.current = { status: 'unavailable' }
    stage()
    expect(screen.getByText('The reference scene could not load.')).toBeTruthy()
    expect(track()).toBeNull()
  })

  it('shows the frame alone, with its provenance, until a look draws', () => {
    reference.current = {
      status: 'ready',
      header,
      neutral: frame(),
      processed: null,
    }
    stage()

    expect(track()!.dataset.rawReferenceRender).toBe('frame')
    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(
      screen.getByText(
        'Reference scene · Google Pixel 8 Pro · CC0 · raw.pixls.us',
      ),
    ).toBeTruthy()
    expect(screen.queryByTestId('split-handle')).toBeNull()
  })

  it('splits the frame without the look against the frame with it, named for the look', () => {
    setActiveLook(testActiveLook({ title: 'Warm Fade' }))
    reference.current = {
      status: 'ready',
      header,
      neutral: frame(),
      processed: frame(),
    }
    stage()

    expect(track()!.dataset.rawReferenceRender).toBe('compare')
    expect(
      track()!.style.getPropertyValue('--raw-compare-split-committed'),
    ).toBe('30%')
    expect(
      screen.getByRole('img', { name: 'Reference scene with Warm Fade' })
        .classList,
    ).toContain('raw-reference-processed')
    expect(screen.getByText('Without the look')).toBeTruthy()
    expect(screen.getByText('Warm Fade')).toBeTruthy()
    expect(screen.getByTestId('split-handle').getAttribute('aria-label')).toBe(
      'Compare the reference scene without and with Warm Fade',
    )
  })

  it('follows the view mode: the look alone, or the frame without it', () => {
    setActiveLook(testActiveLook({ title: 'Warm Fade' }))
    reference.current = {
      status: 'ready',
      header,
      neutral: frame(),
      processed: frame(),
    }
    const { unmount } = stage('processed')
    expect(track()!.dataset.rawReferenceRender).toBe('look')
    expect(
      screen
        .getAllByRole('img')
        .map((image) => image.getAttribute('aria-label')),
    ).toEqual(['Reference scene with Warm Fade'])
    expect(screen.queryByTestId('split-handle')).toBeNull()
    unmount()

    stage('original')
    expect(track()!.dataset.rawReferenceRender).toBe('frame')
    expect(
      screen
        .getAllByRole('img')
        .map((image) => image.getAttribute('aria-label')),
    ).toEqual(['Reference scene'])
  })

  it('shows no split where the surface refuses one, and draws the look alone', () => {
    setActiveLook(testActiveLook({ title: 'Warm Fade' }))
    reference.current = {
      status: 'ready',
      header,
      neutral: frame(),
      processed: frame(),
    }
    stage('compare', false)
    expect(track()!.dataset.rawReferenceRender).toBe('look')
    expect(screen.queryByTestId('split-handle')).toBeNull()
  })

  it('draws nothing while a photo is open', () => {
    reference.current = {
      status: 'ready',
      header,
      neutral: frame(),
      processed: null,
    }
    render(
      <ReferenceRenderProvider photoOpen photoLoading={false}>
        <ReferenceRenderStage
          viewMode="compare"
          splitShown
          split={0.3}
          onSplitChange={vi.fn()}
          disabled={false}
        />
      </ReferenceRenderProvider>,
    )
    expect(track()).toBeNull()
  })
})
