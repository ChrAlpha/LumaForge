import type { RawToolCommands } from '../components/RawWorkflowContext'
import type { LookPageState } from '../services/look/active-look'
import type {
  VerifyOrder,
  VerifyOutcome,
} from '../services/look/verify-look-file'
import type { MeasurementRun } from './useMeasurementRun'
import { useMeasurementRun } from './useMeasurementRun'

export interface LookVerifyView {
  /** The verification of a file against the page's look; null when none ran for it. */
  readonly run: MeasurementRun<VerifyOrder, VerifyOutcome> | null
  readonly verify: (file: File) => void
  readonly cancel: () => void
}

/**
 * A look page's verification of a file against its look. It answers the
 * look and the file it ran with: once the page shows another look it is
 * gone and one still running is cancelled. Only a kept look verifies.
 */
export function useLookVerify(
  page: LookPageState | null,
  commands: Pick<RawToolCommands, 'onLookVerify'>,
): LookVerifyView {
  const lookSha256 =
    page?.standing === 'kept' && page.libraryId ? page.libraryId : null
  const { run, start, cancel } = useMeasurementRun<VerifyOrder, VerifyOutcome>(
    (order) => order.lookSha256 === lookSha256,
  )
  return {
    run,
    verify: (file) => {
      if (!lookSha256) return
      const order: VerifyOrder = { lookSha256, file }
      start(order, (signal) => commands.onLookVerify(order, signal))
    },
    cancel,
  }
}
