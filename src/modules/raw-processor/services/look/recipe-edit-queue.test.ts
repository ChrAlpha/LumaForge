import { describe, expect, it, vi } from 'vitest'

import type { RecipeDraft } from './recipe-draft'
import type { LookSettling } from './recipe-edit-queue'
import { createRecipeEditQueue } from './recipe-edit-queue'

const draft = (title: string): RecipeDraft => ({ title, size: 33, points: [] })

/** A queue over edits and Keeps the test settles, each a look request of its own. */
function queue() {
  const sequence = { current: 0 }
  const runs: Array<{
    work: string
    land: (landed: boolean) => void
  }> = []
  const request = (work: string) =>
    new Promise<boolean>((resolve) => {
      sequence.current++
      runs.push({ work, land: resolve })
    })
  const settling: LookSettling[] = []
  const edits = createRecipeEditQueue(
    {
      edit: (next) => request(next.title),
      keep: () => request('keep'),
    },
    sequence,
    (now) => settling.push(now),
  )
  return { edits, runs, sequence, settling }
}

describe('recipe edits and Keep', () => {
  it('resolve edits one at a time, the newest waiting in place of an older one', async () => {
    const { edits, runs, settling } = queue()
    const first = edits.edit(draft('A1'))
    const second = edits.edit(draft('A2'))
    const third = edits.edit(draft('A3'))
    expect(runs).toHaveLength(1)
    await expect(second).resolves.toBe(false)
    runs[0].land(true)
    await expect(first).resolves.toBe(true)
    expect(runs[1].work).toBe('A3')
    runs[1].land(true)
    await expect(third).resolves.toBe(true)
    expect(settling).toEqual(['recipe-edit', 'recipe-edit', null])
  })

  it('drop the waiting edit once another look request comes after the one in flight, or that one does not land', async () => {
    const { edits, runs, sequence } = queue()
    void edits.edit(draft('A1'))
    const waiting = edits.edit(draft('A2'))
    // Another recipe opens before the first edit lands.
    sequence.current++
    runs[0].land(false)
    await expect(waiting).resolves.toBe(false)
    expect(runs).toHaveLength(1)

    void edits.edit(draft('B1'))
    const after = edits.edit(draft('B2'))
    runs[1].land(false)
    await expect(after).resolves.toBe(false)
    expect(runs).toHaveLength(2)
  })

  it('refuse Keep while an edit runs or waits, so Keep stores the recipe the page shows', async () => {
    const { edits, runs } = queue()
    void edits.edit(draft('A1'))
    const second = edits.edit(draft('A2'))
    await expect(edits.keep()).resolves.toBe(false)
    runs[0].land(true)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
    await expect(edits.keep()).resolves.toBe(false)
    runs[1].land(true)
    await second
    const kept = edits.keep()
    expect(runs.map((at) => at.work)).toEqual(['A1', 'A2', 'keep'])
    runs[2].land(true)
    await expect(kept).resolves.toBe(true)
  })

  it('hold an edit made while Keep stores until it is done, then edit the look as Keep left it', async () => {
    const { edits, runs, sequence, settling } = queue()
    const kept = edits.keep()
    const edit = edits.edit(draft('A1'))
    expect(runs.map((at) => at.work)).toEqual(['keep'])
    // Keep did not store; the page's look is as it was, and the edit runs.
    runs[0].land(false)
    await expect(kept).resolves.toBe(false)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
    runs[1].land(true)
    await expect(edit).resolves.toBe(true)
    expect(settling).toEqual(['keep', 'recipe-edit', null])

    // Another look request while Keep stores: the edit made then is dropped.
    void edits.keep()
    const dropped = edits.edit(draft('A2'))
    sequence.current++
    runs[2].land(true)
    await expect(dropped).resolves.toBe(false)
    expect(runs).toHaveLength(3)
  })
})
