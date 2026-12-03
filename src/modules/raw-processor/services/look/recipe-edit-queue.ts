import type { RecipeDraft } from './recipe-draft'

/** What the page's look waits on: a recipe edit resolving, or Keep storing it. */
export type LookSettling = 'recipe-edit' | 'keep' | null

/**
 * The look stage's recipe edits and Keep, one at a time. A newer edit
 * replaces the one waiting, so a slider scrub resolves its latest value.
 * Keep starts only while nothing runs or waits, so it stores the recipe the
 * page shows; an edit made while Keep stores waits, and edits the look as
 * Keep left it. A waiting edit runs only while no other look request (a
 * load, a choice, an open, Clear) came after the work before it, and is
 * dropped otherwise, as it is when the edit before it did not land.
 */
export function createRecipeEditQueue(
  run: {
    readonly edit: (draft: RecipeDraft) => Promise<boolean>
    readonly keep: () => Promise<boolean>
  },
  sequence: { readonly current: number },
  onSettling: (settling: LookSettling) => void,
) {
  let running: LookSettling = null
  let waiting: {
    readonly draft: RecipeDraft
    readonly settle: (landed: boolean) => void
  } | null = null

  // `landing` has made its request: any later one is another look's.
  const start = (
    work: Exclude<LookSettling, null>,
    landing: Promise<boolean>,
    settle: (landed: boolean) => void,
  ) => {
    running = work
    onSettling(work)
    const own = sequence.current
    const finish = (landed: boolean) => {
      settle(landed)
      const next = waiting
      waiting = null
      if (next && sequence.current === own && (landed || work === 'keep'))
        return start('recipe-edit', run.edit(next.draft), next.settle)
      next?.settle(false)
      running = null
      onSettling(null)
    }
    landing.then(finish, () => finish(false))
  }

  return {
    /** Resolve an edit of the page's recipe; resolves whether it landed. */
    edit(draft: RecipeDraft): Promise<boolean> {
      return new Promise((settle) => {
        if (!running) return start('recipe-edit', run.edit(draft), settle)
        waiting?.settle(false)
        waiting = { draft, settle }
      })
    },
    /** Keep the page's look; refused while an edit runs or waits. */
    keep(): Promise<boolean> {
      if (running) return Promise.resolve(false)
      return new Promise((settle) => start('keep', run.keep(), settle))
    },
  }
}
