import { vi } from 'vitest'

export function stubResizeObserver(
  onObserve?: (callback: ResizeObserverCallback) => void,
) {
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        onObserve?.(this.callback)
      }
      unobserve() {}
      disconnect() {}
    },
  )
}
