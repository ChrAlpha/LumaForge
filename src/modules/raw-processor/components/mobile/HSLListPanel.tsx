import type {
  HSLBandId,
  HSLBandShift,
  NormalizedSelectiveColorBands,
} from '@lumaforge/luma-color-runtime'
import { makeNeutralBand } from '@lumaforge/luma-color-runtime'
import { ChevronDown } from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import { memo, useMemo, useRef, useState } from 'react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'
import { surfaceFade } from '~/lib/spring'

import {
  formatHSLValueShort,
  HSL_BAND_LABEL_KEY,
  HSL_BAND_ORDER,
  HSL_BAND_SWATCH,
  HSL_FIELDS,
  isHSLBandNeutral,
} from '../fields/hsl-fields'
import {
  hslHueTrack,
  hslLightnessTrack,
  hslSaturationTrack,
} from '../shared/slider-tracks'
import { AdjustSliderRow } from './AdjustSliderRow'
import type { AdjustRowCopy } from './useAdjustRowCopy'
import { useAdjustRowCopy } from './useAdjustRowCopy'
import type { AdjustRowHandlers } from './useAdjustRowHandlers'
import { useAdjustRowHandlers } from './useAdjustRowHandlers'

type HSLScrubField = { band: HSLBandId; key: keyof HSLBandShift }
type HSLFieldId = `${HSLBandId}:${keyof HSLBandShift}`

const HSL_FORMAT = Object.fromEntries(
  HSL_FIELDS.map((field) => [
    field.key,
    (value: number) => formatHSLValueShort(field.key, value),
  ]),
) as Record<keyof HSLBandShift, (value: number) => string>

function hslField(id: HSLFieldId): HSLScrubField {
  const [band, key] = id.split(':') as [HSLBandId, keyof HSLBandShift]
  return { band, key }
}

type HSLListPanelProps = {
  value: NormalizedSelectiveColorBands | undefined
  onChange: (band: HSLBandId, shift: Partial<HSLBandShift>) => void
  onScrubChange: (field: HSLScrubField | null) => void
}

function trackForField(band: HSLBandId, key: keyof HSLBandShift): string {
  switch (key) {
    case 'hue':
      return hslHueTrack(band)
    case 'saturation':
      return hslSaturationTrack(band)
    case 'lightness':
      return hslLightnessTrack(band)
  }
}

/**
 * One band: its header and, while open, its three sliders. It takes its
 * band's value and the scrub as it touches this band, so a scrub step
 * renders the band that moves, not the seven beside it.
 */
const HSLBandRow = memo(
  ({
    band,
    value,
    label,
    fieldCopy,
    open,
    activeKey,
    scrubbing,
    onToggle,
    handlersFor,
  }: {
    band: HSLBandId
    value: HSLBandShift
    label: string
    fieldCopy: Record<keyof HSLBandShift, AdjustRowCopy>
    open: boolean
    /** The field of this band being scrubbed, if any. */
    activeKey: keyof HSLBandShift | null
    /** Whether any HSL field is being scrubbed. */
    scrubbing: boolean
    onToggle: (band: HSLBandId) => void
    handlersFor: (id: HSLFieldId) => AdjustRowHandlers
  }) => {
    const prefersReduced = useReducedMotion() ?? false
    const isDirty = !isHSLBandNeutral(value)
    return (
      <div
        data-hsl-band-row={band}
        data-open={open || undefined}
        data-dirty={isDirty || undefined}
        className="grid gap-0.5"
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`hsl-band-fields-${band}`}
          onClick={() => onToggle(band)}
          className={clsxm(
            'inline-grid min-h-11 grid-cols-[18px_minmax(0,1fr)_18px] items-center gap-3 rounded-md border border-transparent px-3 text-left transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lf-green/80',
            open && 'border-lf-amber/55 bg-lf-on-photo-bg-strong',
          )}
        >
          <span
            aria-hidden="true"
            data-hsl-band-swatch={band}
            className="size-2.5 shrink-0 justify-self-center rounded-full ring-1 ring-[oklch(from_var(--color-lf-on-photo-ink)_l_c_h_/_0.32)]"
            style={{ backgroundColor: HSL_BAND_SWATCH[band] }}
          />
          <span
            className={clsxm(
              'truncate text-[0.86rem] font-semibold leading-tight [text-shadow:0_1px_2px_oklch(0_0_0/0.45)]',
              isDirty ? 'text-lf-amber-soft' : 'text-lf-on-photo-ink',
            )}
          >
            {label}
          </span>
          <m.span
            aria-hidden="true"
            animate={{ rotate: open ? 180 : 0 }}
            transition={prefersReduced ? { duration: 0 } : { duration: 0.15 }}
            className="inline-flex items-center justify-center text-lf-on-photo-ink/68"
          >
            <ChevronDown className="size-[14px]" />
          </m.span>
        </button>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key={`hsl-band-fields-${band}`}
              id={`hsl-band-fields-${band}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={surfaceFade}
              className="grid gap-0.5 pb-1"
            >
              {HSL_FIELDS.map((field) => {
                const isActive = activeKey === field.key
                const handlers = handlersFor(`${band}:${field.key}`)
                return (
                  <AdjustSliderRow
                    key={field.key}
                    label={fieldCopy[field.key].label}
                    value={value[field.key]}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    track={trackForField(band, field.key)}
                    formatValue={HSL_FORMAT[field.key]}
                    resetAriaLabel={fieldCopy[field.key].resetAriaLabel}
                    activeScrub={isActive}
                    siblingScrubbing={scrubbing && !isActive}
                    onChange={handlers.onChange}
                    onScrubChange={handlers.onScrubChange}
                  />
                )
              })}
            </m.div>
          )}
        </AnimatePresence>
      </div>
    )
  },
)

const NEUTRAL_BAND = makeNeutralBand()

export function HSLListPanel(props: HSLListPanelProps) {
  const { t } = useI18n()
  const [openBand, setOpenBand] = useState<HSLBandId | null>(null)
  const [scrub, setScrub] = useState<HSLScrubField | null>(null)
  const handlersFor = useAdjustRowHandlers<HSLFieldId>({
    onChange: (id, value) => {
      const { band, key } = hslField(id)
      props.onChange(band, { [key]: value })
    },
    onScrubChange: (id, scrubbing) => {
      const next = scrubbing ? hslField(id) : null
      setScrub(next)
      props.onScrubChange(next)
    },
  })
  const bandLabels = useMemo(
    () =>
      Object.fromEntries(
        HSL_BAND_ORDER.map((band) => [band, t(HSL_BAND_LABEL_KEY[band])]),
      ) as Record<HSLBandId, string>,
    [t],
  )
  const fieldCopy = useAdjustRowCopy(HSL_FIELDS)

  // Opening or closing a band ends any scrub. The toggle keeps its identity
  // and reads the scrub and the parent as they are when it is pressed, so the
  // band rows it is handed to skip a scrub step.
  const latest = useRef({ openBand, scrub, notifyParent: props.onScrubChange })
  latest.current = { openBand, scrub, notifyParent: props.onScrubChange }
  const [toggleBand] = useState(() => (band: HSLBandId) => {
    const current = latest.current
    if (current.scrub) {
      setScrub(null)
      current.notifyParent(null)
    }
    setOpenBand(band === current.openBand ? null : band)
  })

  return (
    <div
      role="group"
      aria-label={t('raw.mobile.adjustList.hslListAria')}
      className="grid gap-0.5"
    >
      {HSL_BAND_ORDER.map((band) => (
        <HSLBandRow
          key={band}
          band={band}
          value={props.value?.[band] ?? NEUTRAL_BAND}
          label={bandLabels[band]}
          fieldCopy={fieldCopy}
          open={band === openBand}
          activeKey={scrub?.band === band ? scrub.key : null}
          scrubbing={scrub !== null}
          onToggle={toggleBand}
          handlersFor={handlersFor}
        />
      ))}
    </div>
  )
}
