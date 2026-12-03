import type { RefObject } from 'react'
import { createPortal } from 'react-dom'

import { useI18n } from '~/lib/i18n'
import type { DecodedImage } from '~/lib/raw/decoder'

import { pickPointOnPhoto } from '../services/preview/pick-point'
import { useRecipePickValue } from '../state/recipe-pick.atoms'

/**
 * The desktop stage while a recipe waits for a pick: a crosshair over the
 * photo whose click answers the pick with the point under it. It lies over
 * the stage's own gestures, so a pick never pans, zooms or moves the split.
 */
export function RecipePickLayer({
  target,
  decodedImageRef,
}: {
  target: HTMLDivElement | null
  decodedImageRef: RefObject<DecodedImage | null>
}) {
  const { t } = useI18n()
  const pick = useRecipePickValue()
  if (!pick || !target) return null
  return createPortal(
    <div
      data-raw-recipe-pick
      className="absolute inset-0 z-20 cursor-crosshair"
      onClick={(event) => {
        const image = decodedImageRef.current
        const surface = target.querySelector('[data-raw-pick-surface]')
        if (!image || !surface) return
        const point = pickPointOnPhoto(
          event.clientX,
          event.clientY,
          surface.getBoundingClientRect(),
          image.width / image.height,
        )
        if (point) pick.onPick(point.u, point.v)
      }}
    >
      <span className="pointer-events-none absolute inset-x-0 top-2 mx-auto w-fit rounded-md bg-lf-surface/90 px-3 py-1.5 text-xs text-lf-on-surface shadow-[0_8px_24px_oklch(0.04_0.006_255/0.5)]">
        {t('raw.look.recipe.picking')}
      </span>
    </div>,
    target,
  )
}
