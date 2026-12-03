import type { RecipeDraft } from './recipe-draft'

/**
 * Recipe edits, resolved one at a time: a newer edit replaces the one
 * waiting, so a slider scrub resolves its latest value. A waiting edit runs
 * only while no other look request (a load, a choice, an open, Keep, Clear)
 * came after the edit in flight, and is dropped otherwise: it belonged to a
 * recipe the page no longer shows. `idle` resolves once nothing runs or
 * waits, so Keep stores the newest edit.
 */
export function createRecipeEditQueue(
  run: (draft: RecipeDraft) => Promise<boolean>,
  sequence: { readonly current: number },
) {
  let running = false
  let waiting: {
    readonly draft: RecipeDraft
    readonly settle: (landed: boolean) => void
  } | null = null
  let idlers: Array<() => void> = []

  const goIdle = () => {
    running = false
    const resolved = idlers
    idlers = []
    for (const resolve of resolved) resolve()
  }

  const start = (draft: RecipeDraft, settle: (landed: boolean) => void) => {
    running = true
    const landing = run(draft)
    // The request this edit made; any later one is another look's.
    const own = sequence.current
    const finish = (landed: boolean) => {
      settle(landed)
      const next = waiting
      waiting = null
      if (!next) return goIdle()
      if (!landed || sequence.current !== own) {
        next.settle(false)
        return goIdle()
      }
      start(next.draft, next.settle)
    }
    landing.then(finish, () => finish(false))
  }

  return {
    /** Resolve an edit of the page's recipe; resolves whether it landed. */
    edit(draft: RecipeDraft): Promise<boolean> {
      return new Promise((settle) => {
        if (!running) return start(draft, settle)
        waiting?.settle(false)
        waiting = { draft, settle }
      })
    },
    idle(): Promise<void> {
      return running
        ? new Promise((resolve) => idlers.push(resolve))
        : Promise.resolve()
    },
  }
}
