import { FolderOpen } from 'lucide-react'

import { useI18n } from '~/lib/i18n'

/**
 * The topbar's action before a photo: open a RAW, where Export sits once one
 * is open. It never waits on the engine; choosing a file retries a failed
 * warm-up, and a press or a hover starts one.
 */
export function MobileOpenRawAction({
  onOpen,
  onPrepareRuntime,
}: {
  onOpen: () => void
  onPrepareRuntime?: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      data-mobile-open-raw
      onClick={() => {
        onPrepareRuntime?.()
        onOpen()
      }}
      onPointerEnter={onPrepareRuntime}
      onFocus={onPrepareRuntime}
      // 44px hit area around a ~32px pill, pressed by the shared 0.5px
      // `translate` shift.
      className="group -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-1 outline-none transition-[translate] duration-[120ms] ease-[cubic-bezier(0.22,1,0.36,1)] active:translate-y-[0.5px]"
    >
      {/* Dark slate on Lab Green: ~4.9:1, AA for this label size. */}
      <span className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-lf-green px-3 text-[0.78rem] font-semibold leading-none text-lf-surface transition-colors duration-150 group-hover:bg-lf-green-hover group-focus-visible:outline-2 group-focus-visible:-outline-offset-1 group-focus-visible:outline-lf-green/80">
        <FolderOpen aria-hidden="true" className="size-3.5 shrink-0" />
        {t('raw.mobile.openRaw')}
      </span>
    </button>
  )
}
