import { fireEvent, render, screen } from '@testing-library/react'
import { AnimatePresence, usePresence } from 'motion/react'
import { expect, it, vi } from 'vitest'

import { LutBrowserDialog } from './LutBrowserDialog'

function Browser({
  kind,
  onOpenChange,
}: {
  kind: 'source' | 'contract'
  onOpenChange: (open: boolean) => void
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
    >
      {kind} options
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
  expect(screen.getByRole('dialog', { name: 'contract' })).toBeInTheDocument()
  view.rerender(
    <AnimatePresence>
      <Browser key="source" kind="source" onOpenChange={sourceChange} />
    </AnimatePresence>,
  )
  expect(screen.getByText('contract options')).toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'contract' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'source' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(sourceChange).toHaveBeenCalledExactlyOnceWith(false)
  expect(contractChange).not.toHaveBeenCalled()
})
