/** A box on screen, as `getBoundingClientRect` reports it. */
export interface ScreenBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where a click lands on the photo: `u` and `v` in [0, 1] across and down
 * the frame, or null off it. `surface` is the element that draws the photo
 * as the stage shows it, zoom and pan included; the frame of `aspect`
 * (width over height) is fitted and centered inside it, as both stages
 * draw it.
 */
export function pickPointOnPhoto(
  clientX: number,
  clientY: number,
  surface: ScreenBox,
  aspect: number,
): { u: number; v: number } | null {
  if (!(surface.width > 0 && surface.height > 0 && aspect > 0)) return null
  const fitsWidth = aspect > surface.width / surface.height
  const width = fitsWidth ? surface.width : surface.height * aspect
  const height = fitsWidth ? surface.width / aspect : surface.height
  const u = (clientX - surface.left - (surface.width - width) / 2) / width
  const v = (clientY - surface.top - (surface.height - height) / 2) / height
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : null
}
