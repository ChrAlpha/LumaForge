import type { PreviewHistogramState } from '@lumaforge/luma-color-runtime'

/** A rebuilt stale or computing state over the same bins says nothing new. */
export function isSameHistogramState(
  current: PreviewHistogramState,
  next: PreviewHistogramState,
) {
  if (current === next) return true
  if (current.state === 'stale' && next.state === 'stale') {
    return current.previous === next.previous
  }
  if (current.state === 'computing' && next.state === 'computing') {
    return current.previous === next.previous
  }
  return false
}
