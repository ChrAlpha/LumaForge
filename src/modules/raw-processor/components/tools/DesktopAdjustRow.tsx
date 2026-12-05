import { useSetAtom } from 'jotai'
import type { ReactNode } from 'react'
import { useId, useMemo, useRef } from 'react'

import { Slider } from '~/components/ui/slider'
import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import { useSliderScrub } from '../../hooks/useSliderScrub'
import { scrubGainBandAtom } from '../../state/scrub.atoms'
import { GAIN_LABEL_KEY } from '../shared/scrub-gain-copy'
import type { SliderTickMark } from '../shared/SliderTicks'
import { SliderTickLabels, SliderTickMarks } from '../shared/SliderTicks'

export interface DesktopAdjustRowProps {
  label: string
  /** Screen-reader prefix when the visible label is not the full field name. */
  labelPrefix?: string
  value: number
  min: number
  max: number
  step: number
  disabled: boolean
  formatValue: (value: number) => string
  valueText?: string
  onChange: (value: number) => void
  /** Directional gradient for the track; see `slider-tracks`. */
  track?: string
  /** Small mark rendered before the label (HSL band swatch). */
  leading?: ReactNode
  /**
   * Accessible name for the slider itself. Defaults to the visible label.
   * HSL passes the axis name here: the eight rows on an axis tab are named
   * by band through the row group, and the slider carries the axis.
   */
  sliderLabel?: string
  /** Expose the row as a labelled group (HSL band rows). */
  asGroup?: boolean
  rowProps?: Record<string, string | undefined>
  /**
   * The value the field rests at and resets to. Defaults to 0; the value
   * reads amber (and is the reset) whenever it is anywhere else.
   */
  neutral?: number
  /** Values the scrub sticks to; defaults to the neutral alone. */
  detents?: readonly number[]
  /** Marks on the track with tiny names under it. */
  ticks?: readonly SliderTickMark[]
  /** Id of text that explains the slider, e.g. why it is disabled. */
  describedBy?: string
}

/**
 * One Adjust field on the desktop tool rail: label, live readout, and a
 * directional slider.
 *
 * Shares `useSliderScrub` with the mobile Adjust list so both surfaces have
 * the same gesture contract: press-and-drag from anywhere on the row, Shift
 * for one-tenth speed, double-click or a click on the amber value to reset,
 * and a `data-scrubbing` hook the chrome can style instead of leaning on
 * `:hover`.
 */
export function DesktopAdjustRow({
  label,
  labelPrefix,
  value,
  min,
  max,
  step,
  disabled,
  formatValue,
  valueText,
  onChange,
  track,
  leading,
  sliderLabel,
  asGroup,
  rowProps,
  neutral = 0,
  detents,
  ticks,
  describedBy,
}: DesktopAdjustRowProps) {
  const { t } = useI18n()
  const labelId = useId()
  const dirty = value !== neutral
  const setGainBand = useSetAtom(scrubGainBandAtom)
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const change = (next: number) => {
    if (!disabledRef.current) onChange(next)
  }
  const reset = () => change(neutral)
  const scrub = useSliderScrub({
    value,
    min,
    max,
    step,
    neutral,
    detents,
    disabled,
    onChange: change,
    onGainChange: setGainBand,
    onReset: reset,
  })
  const fine = scrub.scrubbing && scrub.gain === 'fine'
  const formatted = formatValue(value)
  // The row renders on every scrub step; its reset's name does not move.
  const resetAriaLabel = useMemo(
    () => t('raw.adjust.fieldResetAria', { label }),
    [label, t],
  )

  return (
    <div
      {...rowProps}
      role={asGroup ? 'group' : undefined}
      aria-labelledby={asGroup ? labelId : undefined}
      data-adjust-row
      data-dirty={dirty ? '' : undefined}
      data-scrubbing={scrub.scrubbing || undefined}
      data-scrub-gain={scrub.scrubbing ? scrub.gain : undefined}
      className={clsxm(
        'grid gap-1.5 rounded-md px-1.5 py-0.5 transition-colors duration-150',
        disabled
          ? 'cursor-not-allowed'
          : 'cursor-ew-resize hover:bg-[oklch(0.96_0.006_255/0.04)]',
        // Scrub-active is a state, not a hover: the pointer often leaves the
        // row while dragging, and the mobile surface marks the same moment.
        scrub.scrubbing && 'bg-[oklch(0.96_0.006_255/0.06)]',
        // Grow the thumb the way the mobile row does, one step smaller for
        // mouse density.
        '[&_[data-slot=slider-thumb]]:transition-[width,height,transform,box-shadow] [&_[data-slot=slider-thumb]]:duration-150',
        scrub.scrubbing && '[&_[data-slot=slider-thumb]]:size-[17px]',
      )}
      {...scrub.bind}
    >
      <div className="flex items-center justify-between gap-2 text-[0.8rem]">
        <span className="flex min-w-0 items-center gap-2">
          {leading}
          <label
            id={labelId}
            className={clsxm(
              'truncate font-medium transition-colors duration-150',
              dirty ? 'text-lf-amber-soft' : 'text-lf-on-surface/80',
            )}
          >
            {labelPrefix && <span className="sr-only">{labelPrefix}: </span>}
            {label}
          </label>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {fine && (
            <span className="text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-lf-on-surface/56">
              {t(GAIN_LABEL_KEY.fine)}
            </span>
          )}
          {/* The readout stays one element across states. Swapping a button
              for an output on reset would unmount the focused control and
              drop focus to the body, losing a keyboard user's place in the
              rail. Disabled at neutral, it simply stops being a target. */}
          <button
            type="button"
            disabled={disabled || !dirty}
            aria-label={resetAriaLabel}
            onClick={reset}
            // The Slider root expands its hit area by 19px vertically so the
            // whole row is draggable. That pseudo-element covers this value,
            // so the reset has to sit above it to stay clickable.
            className={clsxm(
              'relative z-10 inline-flex min-h-6 items-center rounded-sm px-1 font-medium tabular-nums transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lf-green/80',
              dirty
                ? 'text-lf-amber-soft hover:text-lf-on-surface'
                : 'cursor-default text-lf-on-surface/80',
            )}
          >
            {formatted}
          </button>
        </span>
      </div>
      <div className="relative">
        {ticks && (
          <SliderTickMarks
            ticks={ticks}
            min={min}
            max={max}
            disabled={disabled}
          />
        )}
        <Slider
          thumbAriaLabel={sliderLabel}
          thumbAriaLabelledBy={sliderLabel ? undefined : labelId}
          thumbAriaValueText={valueText}
          thumbAriaDescribedBy={describedBy}
          value={[value]}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          bipolar
          bipolarAnchor={neutral}
          track={track}
          onValueChange={([next]) => {
            if (next !== undefined) {
              change(next)
            }
          }}
        />
      </div>
      {ticks && (
        <SliderTickLabels
          ticks={ticks}
          min={min}
          max={max}
          className="-mt-0.5"
        />
      )}
    </div>
  )
}
