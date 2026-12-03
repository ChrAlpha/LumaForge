// The look page's sections, Compile and Verify, share their paint. The rail
// is pointer-dense on the desktop surface; the Looks sheet on a phone keeps
// 44px targets.
export const LOOK_SECTION_PAINT = {
  pointer: {
    title: 'text-[0.72rem] font-semibold text-lf-on-surface/85',
    text: 'text-[0.72rem] leading-relaxed text-lf-on-surface/72',
    strong: 'text-lf-on-surface',
    segment: 'h-8 text-[0.72rem]',
    segmentActive: 'text-lf-on-surface',
    action: 'h-8 px-2.5 text-[0.72rem]',
    quiet:
      'text-lf-on-surface/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.06)] enabled:hover:text-lf-on-surface',
  },
  touch: {
    title: 'text-[0.82rem] font-semibold text-lf-on-photo-ink/88',
    text: 'text-[0.78rem] leading-relaxed text-lf-on-photo-ink/72',
    strong: 'text-lf-on-photo-ink',
    segment: 'min-h-11 text-[0.76rem]',
    segmentActive: 'text-lf-on-photo-ink',
    action: 'min-h-11 px-3 text-[0.82rem]',
    quiet:
      'bg-[oklch(0.96_0.006_255/0.05)] text-lf-on-photo-ink/85 enabled:hover:bg-[oklch(0.96_0.006_255/0.08)] enabled:hover:text-lf-on-photo-ink',
  },
} as const
export type LookSectionDensity = keyof typeof LOOK_SECTION_PAINT
export type LookSectionPaint = (typeof LOOK_SECTION_PAINT)[LookSectionDensity]

export const LOOK_SECTION_ACTION =
  'inline-flex items-center gap-1.5 rounded-md font-semibold transition-[background-color,color,translate] duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3.5'
