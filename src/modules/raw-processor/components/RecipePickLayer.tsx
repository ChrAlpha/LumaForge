import type { KeyboardEvent } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useI18n } from '~/lib/i18n'
import type { DecodedPreviewFrame } from '~/lib/preview/preview-frame'

import { aspectFitBox } from '../services/preview/aspect-fit'
import { pickPointOnPhoto } from '../services/preview/pick-point'
import type { RecipePick } from '../state/recipe-pick.atoms'
import { useRecipePickValue } from '../state/recipe-pick.atoms'

/** How far an arrow key moves the point: a hundredth of the photo, a tenth with Shift. */
const STEP = 0.01
const STEP_FAR = 0.1

const PICK_SURFACE = '[data-raw-pick-surface]'

interface PhotoBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where the photo is inside the stage: the frame fitted and centered in the
 * surface that draws it. Null until the stage draws a frame.
 */
function photoBox(
  stage: HTMLElement,
  frame: DecodedPreviewFrame | null,
): PhotoBox | null {
  const surface = stage.querySelector(PICK_SURFACE)
  if (!surface || !frame) return null
  const box = surface.getBoundingClientRect()
  if (!(box.width > 0 && box.height > 0)) return null
  const at = stage.getBoundingClientRect()
  const fit = aspectFitBox(box, frame)
  return {
    left: box.left - at.left + (box.width - fit.width) / 2,
    top: box.top - at.top + (box.height - fit.height) / 2,
    width: fit.width,
    height: fit.height,
  }
}

function samePhotoBox(a: PhotoBox | null, b: PhotoBox | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.left === b.left &&
      a.top === b.top &&
      a.width === b.width &&
      a.height === b.height)
  )
}

/**
 * The stage, on either surface, while a recipe waits for a pick: a
 * crosshair over the photo whose click or tap answers the pick with the
 * point under it. It lies over
 * the stage's own gestures, so a pick never pans, zooms or moves the split.
 * It also takes focus as a point on the photo that the arrow keys move and
 * Enter picks, once the photo shows.
 */
export function RecipePickLayer({
  target,
  frame,
  touch,
}: {
  target: HTMLDivElement | null
  /** The decoded frame the stage draws; null until one is accepted. */
  frame: DecodedPreviewFrame | null
  /** The phone's stage: its line says to tap the photo. */
  touch: boolean
}) {
  const pick = useRecipePickValue()
  if (!pick || !target) return null
  return createPortal(
    <PickSurface pick={pick} target={target} frame={frame} touch={touch} />,
    target,
  )
}

// The stage's own gestures (peek, pan, zoom, the split) that a pick takes
// over while it waits.
const STAGE_GESTURE_EVENTS = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'contextmenu',
] as const

function PickSurface({
  pick,
  target,
  frame,
  touch,
}: {
  pick: RecipePick
  target: HTMLDivElement
  frame: DecodedPreviewFrame | null
  touch: boolean
}) {
  const { t } = useI18n()
  const layerRef = useRef<HTMLDivElement>(null)
  const [point, setPoint] = useState({ u: 0.5, v: 0.5 })
  const [photo, setPhoto] = useState<PhotoBox | null>(null)

  useLayoutEffect(() => layerRef.current?.focus({ preventScroll: true }), [])
  // The stage listens for its gestures natively, above this layer: they
  // stop here, so a pick never peeks, pans or zooms.
  useLayoutEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    const stop = (event: Event) => event.stopPropagation()
    // A wheel the stage would have taken (a zoom) does nothing here, the
    // browser's own page zoom included.
    const still = (event: Event) => {
      event.stopPropagation()
      event.preventDefault()
    }
    for (const type of STAGE_GESTURE_EVENTS) layer.addEventListener(type, stop)
    layer.addEventListener('wheel', still, { passive: false })
    return () => {
      for (const type of STAGE_GESTURE_EVENTS)
        layer.removeEventListener(type, stop)
      layer.removeEventListener('wheel', still)
    }
  }, [])
  // The marker follows the photo frame by frame while the pick waits: the
  // stage can resize, settle its zoom or swap in the surface that draws the
  // photo (the CPU canvas once the worker draws) without telling this layer.
  useLayoutEffect(() => {
    let frameRequest = 0
    const follow = () => {
      const next = photoBox(target, frame)
      setPhoto((was) => (samePhotoBox(was, next) ? was : next))
      frameRequest = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frameRequest)
  }, [frame, target])

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? STEP_FAR : STEP
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key]
    if (by) {
      event.preventDefault()
      setPoint(({ u, v }) => ({
        u: Math.min(1, Math.max(0, u + by[0])),
        v: Math.min(1, Math.max(0, v + by[1])),
      }))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      // Enter picks the point the marker shows: while the photo has moved
      // since the marker was drawn, it brings the marker there instead.
      const now = photoBox(target, frame)
      if (!samePhotoBox(now, photo)) setPhoto(now)
      else if (now) pick.onPick(point.u, point.v)
    }
  }

  return (
    <div
      ref={layerRef}
      data-raw-recipe-pick
      role="button"
      tabIndex={0}
      aria-label={t('raw.look.recipe.pickPoint', {
        x: Math.round(point.u * 100),
        y: Math.round(point.v * 100),
      })}
      // The page's own touch gestures (a pinch that zooms the page) stay
      // off the photo while a pick waits.
      className="absolute inset-0 z-20 cursor-crosshair touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80"
      onKeyDown={move}
      onClick={(event) => {
        const surface = target.querySelector(PICK_SURFACE)
        if (!frame || !surface) return
        const clicked = pickPointOnPhoto(
          event.clientX,
          event.clientY,
          surface.getBoundingClientRect(),
          frame.width / frame.height,
        )
        if (clicked) pick.onPick(clicked.u, clicked.v)
      }}
    >
      <span className="pointer-events-none absolute inset-x-0 top-2 mx-auto w-fit rounded-md bg-lf-surface/90 px-3 py-1.5 text-xs text-lf-on-surface shadow-[0_8px_24px_oklch(0.04_0.006_255/0.5)]">
        {t(touch ? 'raw.look.recipe.pickingTouch' : 'raw.look.recipe.picking')}
      </span>
      {photo && (
        <span
          aria-hidden="true"
          data-raw-recipe-pick-point
          className="pointer-events-none absolute size-5 -translate-1/2 rounded-full shadow-[0_0_0_1.5px_oklch(0.98_0_0),0_0_0_3px_oklch(0.1_0_0/0.6)]"
          style={{
            left: photo.left + point.u * photo.width,
            top: photo.top + point.v * photo.height,
          }}
        />
      )}
    </div>
  )
}
