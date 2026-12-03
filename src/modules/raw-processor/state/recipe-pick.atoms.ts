import { atom } from 'jotai'

import { createAtomHooks } from '~/lib/jotai'

/**
 * A pick the Recipe section asked the stage for: the stage's next click on
 * the photo answers it with the point under the cursor, `u` and `v` in
 * [0, 1] across and down the decoded frame. View state: nothing renders or
 * exports from it.
 */
export interface RecipePick {
  readonly onPick: (u: number, v: number) => void
}

const baseRecipePickAtom = atom<RecipePick | null>(null)

export const [, , useRecipePickValue, , getRecipePick, setRecipePick] =
  createAtomHooks(baseRecipePickAtom)
