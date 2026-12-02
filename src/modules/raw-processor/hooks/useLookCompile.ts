import { useEffect, useRef, useState } from 'react'

import type { RawToolCommands } from '../components/RawWorkflowContext'
import type { LookPageState } from '../services/look/active-look'
import type {
  CameraRawGrid,
  PageCompileTarget,
} from '../services/look/compile-facts'
import { compileTargetOptions } from '../services/look/compile-facts'
import type {
  CompileOrder,
  CompileOutcome,
} from '../services/look/compile-look'
import { sameCompileOrder } from '../services/look/compile-look'
import { useRawToolIntensity } from './useRawToolState'

type Run =
  | { readonly order: CompileOrder; readonly status: 'running' }
  | {
      readonly order: CompileOrder
      readonly status: 'done'
      readonly outcome: CompileOutcome
    }
  /** The compile itself failed (its worker stopped); nothing was measured. */
  | {
      readonly order: CompileOrder
      readonly status: 'failed'
      readonly message: string
    }

export interface LookCompileView {
  readonly target: PageCompileTarget
  readonly setTarget: (target: PageCompileTarget) => void
  readonly grid: CameraRawGrid
  readonly setGrid: (grid: CameraRawGrid) => void
  /** The strength the compile bakes: the look's, as the page shows it. */
  readonly intensity: number
  /** The compile for the look, strength, target and options on the page; null when none ran for them. */
  readonly run: Run | null
  /** An approximate file waits for this confirmation before it downloads. */
  readonly confirming: boolean
  readonly compile: () => void
  readonly cancel: () => void
  /** Download the file: at once when it is exact or close, after `confirm` when approximate. */
  readonly take: () => void
  readonly confirm: () => void
  readonly dismissConfirm: () => void
}

/**
 * A look page's compile: the target and options chosen, and the compile
 * that answers them. A result belongs to the look, strength, target and
 * options it ran with; once any of them changes it is gone and a compile
 * still running is cancelled, so a stale file never downloads. Only a kept
 * look compiles.
 */
export function useLookCompile(
  page: LookPageState | null,
  commands: Pick<RawToolCommands, 'onLookCompile' | 'onCompiledTake'>,
): LookCompileView {
  const intensity = useRawToolIntensity()
  const [target, setTarget] = useState<PageCompileTarget>(
    'panasonic-lumix-cube',
  )
  const [grid, setGrid] = useState<CameraRawGrid>(32)
  const [stored, setStored] = useState<Run | null>(null)
  const [confirming, setConfirming] = useState(false)
  const running = useRef<AbortController | null>(null)

  const order: CompileOrder | null =
    page?.standing === 'kept' && page.libraryId
      ? {
          lookSha256: page.libraryId,
          title: page.title,
          intensity,
          targetId: target,
          options: compileTargetOptions(target, grid),
        }
      : null
  const run =
    stored && order && sameCompileOrder(stored.order, order) ? stored : null
  const stale = stored !== null && run === null

  useEffect(() => {
    if (!stale) return
    running.current?.abort()
    running.current = null
    setStored(null)
    setConfirming(false)
  }, [stale])
  useEffect(() => () => running.current?.abort(), [])

  const compile = () => {
    if (!order) return
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    setConfirming(false)
    const compiling = commands.onLookCompile(order, controller.signal)
    if (!compiling) return
    setStored({ order, status: 'running' })
    compiling.then(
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

  const compiled =
    run?.status === 'done' && run.outcome.kind === 'compiled'
      ? run.outcome
      : null
  const take = () => {
    if (!compiled) return
    if (compiled.report.verdict === 'approximate' && !confirming) {
      setConfirming(true)
      return
    }
    setConfirming(false)
    commands.onCompiledTake(compiled)
  }

  return {
    target,
    setTarget,
    grid,
    setGrid,
    intensity,
    run,
    confirming,
    compile,
    cancel,
    take,
    confirm: take,
    dismissConfirm: () => setConfirming(false),
  }
}
