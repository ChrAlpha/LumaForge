import { useState } from 'react'

import { canWriteCards } from '~/lib/looks/card-delivery'

import type { RawToolCommands } from '../components/RawWorkflowContext'
import type { LookPageState } from '../services/look/active-look'
import type {
  CameraRawGrid,
  PageCompileTarget,
} from '../services/look/compile-facts'
import { compileTargetOptions } from '../services/look/compile-facts'
import type {
  CardWriteOutcome,
  CompiledOutcome,
  CompileOrder,
  CompileOutcome,
} from '../services/look/compile-look'
import { sameCompileOrder } from '../services/look/compile-look'
import type { MeasurementRun } from './useMeasurementRun'
import { useMeasurementRun } from './useMeasurementRun'
import { useRawToolIntensity } from './useRawToolState'

/** What a compiled file is taken by: a download, or a write to a card. */
export type CompiledAction = 'download' | 'card'

/** A write of the compiled file to a card: under way, or what it came to. */
export type CardWriteView =
  | { readonly status: 'writing' }
  | { readonly status: 'done'; readonly outcome: CardWriteOutcome }

export interface LookCompileView {
  readonly target: PageCompileTarget
  readonly setTarget: (target: PageCompileTarget) => void
  readonly grid: CameraRawGrid
  readonly setGrid: (grid: CameraRawGrid) => void
  /** The strength the compile bakes: the look's, as the page shows it. */
  readonly intensity: number
  /** The compile for the look, strength, target and options on the page; null when none ran for them. */
  readonly run: MeasurementRun<CompileOrder, CompileOutcome> | null
  /** The action an approximate file waits on a confirmation for; null when none waits. */
  readonly confirming: CompiledAction | null
  readonly compile: () => void
  readonly cancel: () => void
  /** Download the file: at once when it is exact or close, after `confirm` when approximate. */
  readonly take: () => void
  /** Whether the file goes to a card's root and this browser can write to a folder. */
  readonly cardWritable: boolean
  /** Write the file to a card the user picks, gated as `take` is. */
  readonly writeToCard: () => void
  /** The write of this compile's file to a card; null before one. */
  readonly card: CardWriteView | null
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
  commands: Pick<
    RawToolCommands,
    'onLookCompile' | 'onCompiledTake' | 'onCompiledCardWrite'
  >,
): LookCompileView {
  const intensity = useRawToolIntensity()
  const [target, setTarget] = useState<PageCompileTarget>(
    'panasonic-lumix-cube',
  )
  const [grid, setGrid] = useState<CameraRawGrid>(32)
  const [confirming, setConfirming] = useState<CompiledAction | null>(null)
  // A write belongs to the compiled file it took; another compile shows none.
  const [card, setCard] = useState<{
    readonly of: CompiledOutcome
    readonly view: CardWriteView
  } | null>(null)

  const order: CompileOrder | null =
    page?.standing === 'kept' && page.libraryId
      ? {
          lookSha256: page.libraryId,
          intensity,
          targetId: target,
          options: compileTargetOptions(target, grid),
        }
      : null
  const { run, start, cancel } = useMeasurementRun<
    CompileOrder,
    CompileOutcome
  >((asked) => order !== null && sameCompileOrder(asked, order))

  const compile = () => {
    if (!order) return
    setConfirming(null)
    start(order, (signal) => commands.onLookCompile(order, signal))
  }

  const compiled =
    run?.status === 'done' && run.outcome.kind === 'compiled'
      ? run.outcome
      : null
  // A write's status goes with the file it wrote: once that result is gone,
  // so is the status and its hold on the file's bytes.
  if (card && card.of !== compiled) setCard(null)

  const act = (action: CompiledAction) => {
    if (!compiled) return
    if (compiled.report.verdict === 'approximate' && confirming !== action) {
      setConfirming(action)
      return
    }
    setConfirming(null)
    if (action === 'download') {
      commands.onCompiledTake(compiled)
      return
    }
    // The picker opens in this call, inside the click.
    const writing = commands.onCompiledCardWrite(compiled)
    if (!writing) return
    setCard({ of: compiled, view: { status: 'writing' } })
    void writing.then((outcome) =>
      setCard((current) =>
        current?.of === compiled
          ? { of: compiled, view: { status: 'done', outcome } }
          : current,
      ),
    )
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
    take: () => act('download'),
    cardWritable:
      compiled?.artifact.delivery === 'card-root' && canWriteCards(),
    writeToCard: () => act('card'),
    card: card?.of === compiled ? card.view : null,
    confirm: () => {
      if (confirming) act(confirming)
    },
    dismissConfirm: () => setConfirming(null),
  }
}
