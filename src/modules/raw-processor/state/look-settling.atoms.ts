import { atom } from 'jotai'

import { createAtomHooks } from '~/lib/jotai'

import type { LookSettling } from '../services/look/recipe-edit-queue'

/**
 * What the page's look waits on: a recipe edit resolving, or Keep storing
 * it. Keep waits while it is not null. View state: nothing renders or
 * exports from it.
 */
const baseLookSettlingAtom = atom<LookSettling>(null)

export const [, , useLookSettlingValue, , , setLookSettling] =
  createAtomHooks(baseLookSettlingAtom)
