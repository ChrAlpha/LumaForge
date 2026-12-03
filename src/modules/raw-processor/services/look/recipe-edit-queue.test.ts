import { describe, expect, it, vi } from 'vitest'

import type { RecipeDraft } from './recipe-draft'
import type { LookSettling } from './recipe-edit-queue'
import { createRecipeEditQueue } from './recipe-edit-queue'

const draft = (title: string): RecipeDraft => ({ title, size: 33, points: [] })

/** A queue over edits and Keeps the test lands, and other look requests it makes. */
function queue() {
  const sequence = { current: 0 }
  const runs: Array<{
    work: string
    newest: () => boolean
    land: (landed: boolean) => void
  }> = []
  const request = (work: string, newest: () => boolean) =>
    new Promise<boolean>((resolve) => {
      runs.push({ work, newest, land: resolve })
    })
  const settling: LookSettling[] = []
  const edits = createRecipeEditQueue(
    {
      edit: (next, turn) => request(next.title, turn),
      keep: (turn) => request('keep', turn),
    },
    sequence,
    (now) => settling.push(now),
  )
  /** Another look request: a load, an open, New recipe, Clear. */
  const other = () => ++sequence.current
  return { edits, runs, other, settling }
}

describe('recipe edits and Keep', () => {
  it('resolve edits one at a time, the newest waiting in place of an older one, none superseding an earlier', async () => {
    const { edits, runs, settling } = queue()
    const first = edits.edit(draft('A1'))
    const second = edits.edit(draft('A2'))
    const third = edits.edit(draft('A3'))
    expect(runs).toHaveLength(1)
    await expect(second).resolves.toBe(false)
    // The edits after it are the queue's own: the first still lands.
    expect(runs[0].newest()).toBe(true)
    runs[0].land(true)
    await expect(first).resolves.toBe(true)
    expect(runs[1].work).toBe('A3')
    runs[1].land(true)
    await expect(third).resolves.toBe(true)
    expect(settling).toEqual(['recipe-edit', 'recipe-edit', null])
  })

  it('drop an edit another look request came after, and run one made after it', async () => {
    const { edits, runs, other } = queue()
    void edits.edit(draft('A1'))
    const waiting = edits.edit(draft('A2'))
    // Another recipe opens: both edits of the first are behind it.
    other()
    expect(runs[0].newest()).toBe(false)
    // And the user edits the one that opened while the first edit resolves.
    const opened = edits.edit(draft('B1'))
    await expect(waiting).resolves.toBe(false)
    runs[0].land(false)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
    expect(runs[1].work).toBe('B1')
    expect(runs[1].newest()).toBe(true)
    runs[1].land(true)
    await expect(opened).resolves.toBe(true)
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

  it('hold an edit made while Keep stores until it is done, without taking Keep’s place', async () => {
    const { edits, runs, other, settling } = queue()
    const kept = edits.keep()
    const edit = edits.edit(draft('A1'))
    expect(runs.map((at) => at.work)).toEqual(['keep'])
    expect(runs[0].newest()).toBe(true)
    runs[0].land(true)
    await expect(kept).resolves.toBe(true)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
    runs[1].land(true)
    await expect(edit).resolves.toBe(true)
    expect(settling).toEqual(['keep', 'recipe-edit', null])

    // Another look while Keep stores: an edit made before it is dropped,
    void edits.keep()
    const before = edits.edit(draft('A2'))
    other()
    runs[2].land(false)
    await expect(before).resolves.toBe(false)
    expect(runs).toHaveLength(3)
    // and one made after it runs.
    void edits.keep()
    other()
    const after = edits.edit(draft('B1'))
    expect(runs[3].newest()).toBe(false)
    runs[3].land(false)
    await vi.waitFor(() => expect(runs).toHaveLength(5))
    expect(runs[4].work).toBe('B1')
    runs[4].land(true)
    await expect(after).resolves.toBe(true)
  })
})
