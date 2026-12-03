import { describe, expect, it, vi } from 'vitest'

import type { RecipeDraft } from './recipe-draft'
import { createRecipeEditQueue } from './recipe-edit-queue'

const draft = (title: string): RecipeDraft => ({ title, size: 33, points: [] })

/** A queue over resolves the test settles, each a look request of its own. */
function queue() {
  const sequence = { current: 0 }
  const runs: Array<{ draft: RecipeDraft; land: (landed: boolean) => void }> =
    []
  const run = vi.fn(
    (next: RecipeDraft) =>
      new Promise<boolean>((resolve) => {
        sequence.current++
        runs.push({ draft: next, land: resolve })
      }),
  )
  return { edits: createRecipeEditQueue(run, sequence), runs, run, sequence }
}

describe('recipe edits', () => {
  it('resolves one at a time, the newest waiting in place of an older one', async () => {
    const { edits, runs, run } = queue()
    const first = edits.edit(draft('A1'))
    const second = edits.edit(draft('A2'))
    const third = edits.edit(draft('A3'))
    expect(run).toHaveBeenCalledTimes(1)
    await expect(second).resolves.toBe(false)
    runs[0].land(true)
    await expect(first).resolves.toBe(true)
    expect(runs[1].draft.title).toBe('A3')
    runs[1].land(true)
    await expect(third).resolves.toBe(true)
  })

  it('drops the waiting edit once another look request comes after the one in flight, or that one does not land', async () => {
    const { edits, runs, run, sequence } = queue()
    edits.edit(draft('A1'))
    const waiting = edits.edit(draft('A2'))
    // Another recipe opens before the first edit lands.
    sequence.current++
    runs[0].land(false)
    await expect(waiting).resolves.toBe(false)
    expect(run).toHaveBeenCalledTimes(1)

    edits.edit(draft('B1'))
    const after = edits.edit(draft('B2'))
    runs[1].land(false)
    await expect(after).resolves.toBe(false)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('is idle once nothing runs or waits, for Keep to store the newest edit', async () => {
    const { edits, runs } = queue()
    await edits.idle()
    edits.edit(draft('A1'))
    edits.edit(draft('A2'))
    let idle = false
    void edits.idle().then(() => (idle = true))
    runs[0].land(true)
    await Promise.resolve()
    expect(idle).toBe(false)
    runs[1].land(true)
    await vi.waitFor(() => expect(idle).toBe(true))
  })
})
