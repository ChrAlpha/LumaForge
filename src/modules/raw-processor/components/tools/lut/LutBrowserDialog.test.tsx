import { fireEvent, render, screen } from '@testing-library/react'
import { AnimatePresence, usePresence } from 'motion/react'
import { useLayoutEffect } from 'react'
import { expect, it, vi } from 'vitest'

import { LutBrowserDialog } from './LutBrowserDialog'

function Browser({
  kind,
  onOpenChange,
  triggerElement,
}: {
  kind: 'source' | 'contract'
  onOpenChange: (open: boolean) => void
  triggerElement?: HTMLElement
}) {
  // Keep the outgoing card mounted until after the keyboard interaction.
  usePresence()
  return (
    <LutBrowserDialog
      kind={kind}
      id={kind}
      layout={{ placement: 'sidecar' }}
      dialogLabel={kind}
      title={kind}
      description="LUTs"
      closeLabel="Close"
      onOpenChange={onOpenChange}
      triggerElement={triggerElement}
    >
      <div
        data-testid={`${kind}-list`}
        style={{ height: 80, overflowY: 'auto' }}
      >
        <div style={{ height: 400 }}>{kind} options</div>
      </div>
    </LutBrowserDialog>
  )
}

it('gives Escape to the open browser while the previous card animates out', () => {
  const contractChange = vi.fn()
  const sourceChange = vi.fn()
  const view = render(
    <AnimatePresence>
      <Browser key="contract" kind="contract" onOpenChange={contractChange} />
    </AnimatePresence>,
  )
  const outgoing = screen.getByRole('dialog', { name: 'contract' })
  const list = screen.getByTestId('contract-list')
  list.scrollTop = 180
  view.rerender(
    <AnimatePresence>
      <Browser key="source" kind="source" onOpenChange={sourceChange} />
    </AnimatePresence>,
  )
  expect(screen.getByTestId('contract-list')).toBe(list)
  expect(outgoing).toContainElement(list)
  expect(list.scrollTop).toBe(180)
  expect(screen.queryByRole('dialog', { name: 'contract' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'source' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(sourceChange).toHaveBeenCalledExactlyOnceWith(false)
  expect(contractChange).not.toHaveBeenCalled()
})

it('handles Escape on the new trigger as soon as its browser opens', () => {
  const contractChange = vi.fn()
  const sourceChange = vi.fn()
  render(<button>Open source</button>)
  const trigger = screen.getByRole('button', { name: 'Open source' })
  function Source() {
    useLayoutEffect(() => {
      trigger.focus()
      fireEvent.keyDown(trigger, { key: 'Escape' })
    }, [])
    return (
      <Browser
        kind="source"
        triggerElement={trigger}
        onOpenChange={sourceChange}
      />
    )
  }
  const view = render(
    <AnimatePresence>
      <Browser key="contract" kind="contract" onOpenChange={contractChange} />
    </AnimatePresence>,
  )
  view.rerender(
    <AnimatePresence>
      <Source key="source" />
    </AnimatePresence>,
  )
  expect(sourceChange).toHaveBeenCalledExactlyOnceWith(false)
  expect(contractChange).not.toHaveBeenCalled()
})
