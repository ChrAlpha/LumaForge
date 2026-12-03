import { act, render, screen } from '@testing-library/react'
import { Activity } from 'react'
import { describe, expect, it } from 'vitest'

import { useMeasurementRun } from './useMeasurementRun'

/** A section that starts one measurement on mount, which never answers. */
function Section({ seen }: { seen: AbortSignal[] }) {
  const { run, start } = useMeasurementRun<string, string>(() => true)
  return (
    <>
      <p data-testid="status">{run?.status ?? 'idle'}</p>
      <button
        type="button"
        onClick={() =>
          start('order', (signal) => {
            seen.push(signal)
            return new Promise<string>(() => {})
          })
        }
      >
        Measure
      </button>
    </>
  )
}

describe('a look page measurement', () => {
  it('ends, and shows none, when its section is hidden under an Activity that keeps state', () => {
    const seen: AbortSignal[] = []
    const view = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <Section seen={seen} />
      </Activity>
    )
    const { rerender } = render(view('visible'))
    act(() => screen.getByRole('button', { name: 'Measure' }).click())
    expect(screen.getByTestId('status')).toHaveTextContent('running')

    // A desktop card collapses: its effects unmount, its state stays.
    rerender(view('hidden'))
    expect(seen[0].aborted).toBe(true)
    rerender(view('visible'))
    expect(screen.getByTestId('status')).toHaveTextContent('idle')
  })
})
