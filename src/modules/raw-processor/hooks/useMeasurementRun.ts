import { useEffect, useRef, useState } from 'react'

/** A measurement on a worker for one order: running, answered, or failed (its worker stopped). */
export type MeasurementRun<Order, Outcome> =
  | { readonly order: Order; readonly status: 'running' }
  | {
      readonly order: Order
      readonly status: 'done'
      readonly outcome: Outcome
    }
  | {
      readonly order: Order
      readonly status: 'failed'
      readonly message: string
    }

/**
 * The latest measurement a look page asked for. A run belongs to its order:
 * once the page no longer asks for that order (`belongs`), the run is gone
 * and a measurement still running is cancelled, so a stale answer never
 * shows. Starting another, cancelling, unmounting or hiding cancels the one
 * running.
 */
export function useMeasurementRun<Order, Outcome>(
  belongs: (order: Order) => boolean,
) {
  const [stored, setStored] = useState<MeasurementRun<Order, Outcome> | null>(
    null,
  )
  const running = useRef<AbortController | null>(null)
  const run = stored && belongs(stored.order) ? stored : null
  const stale = stored !== null && run === null

  useEffect(() => {
    if (!stale) return
    running.current?.abort()
    running.current = null
    setStored(null)
  }, [stale])
  // Unmounted, or hidden under an <Activity> that keeps the state: the
  // measurement ends with its worker, so no run is left saying it runs.
  useEffect(
    () => () => {
      running.current?.abort()
      running.current = null
      setStored((run) => (run?.status === 'running' ? null : run))
    },
    [],
  )

  /** Start measuring `order`; a command that declines (looks cannot change) starts nothing. */
  const start = (
    order: Order,
    measure: (signal: AbortSignal) => Promise<Outcome> | undefined,
  ) => {
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    const measuring = measure(controller.signal)
    if (!measuring) {
      running.current = null
      return
    }
    setStored({ order, status: 'running' })
    measuring.then(
      (outcome) => {
        if (controller.signal.aborted) return
        running.current = null
        setStored({ order, status: 'done', outcome })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        running.current = null
        setStored({
          order,
          status: 'failed',
          message: error instanceof Error ? error.message : String(error),
        })
      },
    )
  }

  const cancel = () => {
    running.current?.abort()
    running.current = null
    setStored(null)
  }

  return { run, start, cancel }
}
