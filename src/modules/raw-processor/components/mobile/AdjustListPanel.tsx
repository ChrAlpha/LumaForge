import type { HSLBandId, HSLBandShift } from '@lumaforge/luma-color-runtime'
import { RotateCcw } from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import type { ComponentProps } from 'react'
import { memo, useCallback, useId, useState } from 'react'

import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'
import { surfaceFade } from '~/lib/spring'
import type { ManualTransform } from '~/lib/transform/transform-types'

import type { RawToolAdjustments } from '../../hooks/useRawToolState'
import {
  useRawToolAdjustments,
  useRawToolAdjustmentsSummary,
} from '../../hooks/useRawToolState'
import { DOCK_SPRING } from '../../motion'
import type { ColorValue } from '../color-fields'
import { isColorNeutral } from '../color-fields'
import { isHSLNeutral } from '../fields/hsl-fields'
import type { ToneValue } from '../tone-fields'
import { isToneNeutral } from '../tone-fields'
import { ColorListPanel } from './ColorListPanel'
import { HSLListPanel } from './HSLListPanel'
import { ToneListPanel } from './ToneListPanel'

type Section = 'tone' | 'color' | 'hsl'

export type ScrubFieldId =
  | { kind: 'tone'; key: keyof ToneValue }
  | { kind: 'color'; key: keyof ColorValue }
  | { kind: 'hsl'; band: HSLBandId; key: keyof HSLBandShift }
  // Transform scrubs report on the same channel: the HUD, the topbar fade and
  // the dock dim are properties of "a value is moving", not of which tool.
  | { kind: 'transform'; key: keyof ManualTransform }
  // The Look deck's Strength row: how much of the LUT reaches the photo.
  | { kind: 'strength' }

type AdjustListPanelProps = {
  onToneChange: (patch: Partial<ToneValue>) => void
  onColorChange: (patch: Partial<ColorValue>) => void
  onSelectiveColorChange: (
    band: HSLBandId,
    shift: Partial<HSLBandShift>,
  ) => void
  onToneReset: () => void
  onColorReset: () => void
  onSelectiveColorReset: () => void
  onScrubChange: (field: ScrubFieldId | null) => void
  scrubbing?: boolean
}

const SECTIONS: {
  id: Section
  labelKey: 'raw.adjust.tone' | 'raw.adjust.color' | 'raw.adjust.hsl'
}[] = [
  { id: 'tone', labelKey: 'raw.adjust.tone' },
  { id: 'color', labelKey: 'raw.adjust.color' },
  { id: 'hsl', labelKey: 'raw.adjust.hsl' },
]

const SECTION_NEUTRAL: Record<
  Section,
  (adjustments: RawToolAdjustments) => boolean
> = {
  tone: (adjustments) => isToneNeutral(adjustments.tone),
  color: (adjustments) => isColorNeutral(adjustments.color),
  hsl: (adjustments) => isHSLNeutral(adjustments.selectiveColor),
}

// Each section reads what it shows from the store, below the motion that
// fades it in, so a scrub step renders the list that moves and leaves the
// panel, its section motion and its tabs alone.

function ToneSection(
  props: Omit<ComponentProps<typeof ToneListPanel>, 'tone'>,
) {
  const { tone } = useRawToolAdjustments()
  return <ToneListPanel tone={tone} {...props} />
}

function ColorSection(
  props: Omit<ComponentProps<typeof ColorListPanel>, 'color'>,
) {
  const { color } = useRawToolAdjustments()
  return <ColorListPanel color={color} {...props} />
}

function HSLSection(props: Omit<ComponentProps<typeof HSLListPanel>, 'value'>) {
  const { selectiveColor } = useRawToolAdjustments()
  return <HSLListPanel value={selectiveColor} {...props} />
}

export function AdjustListPanel(props: AdjustListPanelProps) {
  const { t } = useI18n()
  const [section, setSection] = useState<Section>('tone')
  const isNeutral = useRawToolAdjustmentsSummary(SECTION_NEUTRAL[section])
  const onSectionReset =
    section === 'tone'
      ? props.onToneReset
      : section === 'color'
        ? props.onColorReset
        : props.onSelectiveColorReset
  const scrubbing = props.scrubbing === true
  const { onScrubChange } = props
  const selectSection = useCallback(
    (next: Section) => {
      onScrubChange(null)
      setSection(next)
    },
    [onScrubChange],
  )

  return (
    <div
      role="region"
      aria-label={t('raw.mobile.adjustList.aria')}
      data-scrubbing={scrubbing || undefined}
      className="flex h-full flex-col gap-2"
    >
      <AdjustSectionBar
        section={section}
        onSelect={selectSection}
        isNeutral={isNeutral}
        onReset={onSectionReset}
        scrubbing={scrubbing}
      />
      <div
        data-adjust-list-scroll
        // Independent scroll region — slider list scrolls here, never
        // crosses the chrome above. -mx-3.5 lets rows + the scrub-row
        // lift wash bleed edge-to-edge of the dock padding-box.
        className="-mx-3.5 min-h-0 flex-1 overflow-y-auto px-3.5"
      >
        <AnimatePresence mode="wait" initial={false}>
          {section === 'tone' ? (
            <m.div
              key="tone"
              data-adjust-list-section="tone"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={surfaceFade}
            >
              <ToneSection
                onChange={props.onToneChange}
                onScrubChange={(field) =>
                  props.onScrubChange(
                    field ? { kind: 'tone', key: field.key } : null,
                  )
                }
              />
            </m.div>
          ) : section === 'color' ? (
            <m.div
              key="color"
              data-adjust-list-section="color"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={surfaceFade}
            >
              <ColorSection
                onChange={props.onColorChange}
                onScrubChange={(field) =>
                  props.onScrubChange(
                    field ? { kind: 'color', key: field.key } : null,
                  )
                }
              />
            </m.div>
          ) : (
            <m.div
              key="hsl"
              data-adjust-list-section="hsl"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={surfaceFade}
            >
              <HSLSection
                onChange={props.onSelectiveColorChange}
                onScrubChange={(field) =>
                  props.onScrubChange(
                    field
                      ? { kind: 'hsl', band: field.band, key: field.key }
                      : null,
                  )
                }
              />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

/**
 * The section tabs and the section's reset. A scrub step leaves every prop
 * the same, so the bar, and the underline motion measures for its slide,
 * stay out of the step's commit.
 */
const AdjustSectionBar = memo(
  ({
    section,
    onSelect,
    isNeutral,
    onReset,
    scrubbing,
  }: {
    section: Section
    onSelect: (section: Section) => void
    isNeutral: boolean
    onReset: () => void
    scrubbing: boolean
  }) => {
    const { t } = useI18n()
    const prefersReduced = useReducedMotion() ?? false
    // Per-instance id so multiple AdjustListPanels (e.g. a future side-by-side)
    // animate their own indicators rather than fighting over a shared layoutId.
    const indicatorLayoutId = useId()
    const resetLabel =
      section === 'tone'
        ? t('raw.tone.reset')
        : section === 'color'
          ? t('raw.color.reset')
          : t('raw.hsl.reset')

    return (
      <div
        data-adjust-section-chrome
        className={clsxm(
          // Header in a flex column — never overlaps the slider list, so
          // we don't need an opaque "obscurer" bg. The slider list lives
          // in its own scroll region beneath and cannot reach the chrome.
          'shrink-0',
          // Negative x margin extends the bar edge-to-edge of the dock's
          // padding-box, covering the px-3.5 lateral gutters; matching
          // px-3.5 restores the inner content position.
          '-mx-3.5 px-3.5',
          'grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2',
          // The bar sits flush under the deck's own top hairline and paints
          // nothing of its own above: one seam at the top of the deck. Its
          // only line is the divider under the tabs, which the active
          // underline rides.
          'border-b border-lf-on-photo-bord-soft',
          'transition-opacity duration-150',
          // Dim, do not delete: the section you are in is context a
          // photographer keeps reading while a value moves.
          scrubbing && 'pointer-events-none opacity-45',
        )}
      >
        <div
          role="tablist"
          aria-label={t('raw.adjust.title')}
          className="inline-flex min-h-11 items-stretch gap-5 px-0.5"
        >
          {SECTIONS.map((s) => {
            const isActive = s.id === section
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  if (!isActive) onSelect(s.id)
                }}
                className={clsxm(
                  'relative inline-flex min-h-11 items-center px-1 text-[0.86rem] font-medium leading-none tracking-normal transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lf-green/80',
                  isActive
                    ? 'font-semibold text-lf-on-photo-ink'
                    : 'text-lf-on-photo-ink/62 hover:text-lf-on-photo-ink/88',
                )}
              >
                {t(s.labelKey)}
                {isActive && (
                  <m.span
                    aria-hidden="true"
                    layoutId={prefersReduced ? undefined : indicatorLayoutId}
                    transition={DOCK_SPRING}
                    className="absolute inset-x-1 -bottom-px h-0.5 rounded-lf-pill bg-[oklch(0.96_0.006_255/0.85)]"
                  />
                )}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={onReset}
          disabled={isNeutral}
          aria-label={resetLabel}
          className="-mr-1 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-transparent text-lf-on-photo-ink/82 transition-colors hover:bg-[oklch(0.96_0.006_255/0.08)] hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lf-green/80 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-lf-on-photo-ink/82"
        >
          <RotateCcw
            aria-hidden="true"
            className="size-[18px] stroke-current"
          />
        </button>
      </div>
    )
  },
)
