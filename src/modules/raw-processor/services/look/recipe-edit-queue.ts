import type { RecipeDraft } from './recipe-draft'

/** What the page's look waits on: a recipe edit resolving, or Keep storing it. */
export type LookSettling = 'recipe-edit' | 'keep' | null

/** Whether a request is still the newest the page made. */
type Turn = () => boolean

/**
 * The look stage's recipe edits and Keep, one at a time. Each takes its
 * place in the page's request order when the user makes it: the queue's own
 * later edits follow it and never supersede it, and any other look request
 * after it (a load, a choice, an open, New recipe, Clear) does. A newer edit
 * replaces the one waiting, so a slider scrub resolves its latest value, and
 * a waiting edit runs only while no other request came after it. Keep starts
 * only while no edit runs or waits, so it stores the recipe the page shows;
 * an edit made while Keep stores waits for it, and edits the look as Keep
 * left it.
 */
export function createRecipeEditQueue(
  run: {
    readonly edit: (draft: RecipeDraft, turn: Turn) => Promise<boolean>
    readonly keep: (turn: Turn) => Promise<boolean>
  },
  sequence: { current: number },
  onSettling: (settling: LookSettling) => void,
) {
  // The places this queue took since it was last idle.
  const own = new Set<number>()
  const takeTurn = (): Turn => {
    const at = ++sequence.current
    own.add(at)
    return () => {
      for (let later = at + 1; later <= sequence.current; later++)
        if (!own.has(later)) return false
      return true
    }
  }

  let running: LookSettling = null
  let waiting: {
    readonly draft: RecipeDraft
    readonly turn: Turn
    readonly settle: (landed: boolean) => void
  } | null = null

  const start = (
    work: Exclude<LookSettling, null>,
    landing: Promise<boolean>,
    settle: (landed: boolean) => void,
  ) => {
    running = work
    onSettling(work)
    const finish = (landed: boolean) => {
      settle(landed)
      const next = waiting
      waiting = null
      if (next?.turn())
        return start(
          'recipe-edit',
          run.edit(next.draft, next.turn),
          next.settle,
        )
      next?.settle(false)
      running = null
      own.clear()
      onSettling(null)
    }
    landing.then(finish, () => finish(false))
  }

  return {
    /** Resolve an edit of the page's recipe; resolves whether it landed. */
    edit(draft: RecipeDraft): Promise<boolean> {
      const turn = takeTurn()
      return new Promise((settle) => {
        if (!running) return start('recipe-edit', run.edit(draft, turn), settle)
        waiting?.settle(false)
        waiting = { draft, turn, settle }
      })
    },
    /** Keep the page's look; refused while an edit runs or waits. */
    keep(): Promise<boolean> {
      if (running) return Promise.resolve(false)
      return new Promise((settle) =>
        start('keep', run.keep(takeTurn()), settle),
      )
    },
  }
}
