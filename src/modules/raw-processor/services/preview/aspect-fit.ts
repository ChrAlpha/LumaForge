/** A CSS box size in layout pixels. */
export interface BoxSize {
  width: number
  height: number
}

/**
 * The largest box with the source aspect ratio that fits the container, or
 * the container itself while the source has no size.
 */
export function aspectFitBox(container: BoxSize, source: BoxSize): BoxSize {
  if (source.width <= 0 || source.height <= 0) {
    return { width: container.width, height: container.height }
  }
  const aspectRatio = source.width / source.height
  const containerAspect = container.width / container.height
  if (aspectRatio > containerAspect) {
    return { width: container.width, height: container.width / aspectRatio }
  }
  return { width: container.height * aspectRatio, height: container.height }
}
