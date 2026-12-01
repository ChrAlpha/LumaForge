import type { ReactNode } from 'react'

import { clsxm } from '~/lib/cn'

// The labels hang off `--raw-compare-track-bottom`, which the split handle
// publishes, so they sit on the photograph rather than in the mat below it.
const LABEL_CLASS =
  'raw-lab-compare-label pointer-events-none absolute bottom-[calc(var(--raw-compare-track-bottom,0px)+18px)] z-[7] max-w-[calc(50%-32px)] rounded-full border border-[var(--color-stage-hairline)] bg-[var(--color-stage-panel)] px-2.5 py-1.5 text-xs font-medium leading-tight text-[var(--color-on-stage)] transition-opacity duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] max-[640px]:max-w-[calc(50%-22px)]'

/** What each side of the compare split shows. */
export function CompareLabels({
  left,
  right,
}: {
  left: ReactNode
  right: ReactNode
}) {
  return (
    <>
      <span className={clsxm(LABEL_CLASS, 'left-[18px]')}>{left}</span>
      <span className={clsxm(LABEL_CLASS, 'right-[18px] left-auto')}>
        {right}
      </span>
    </>
  )
}
