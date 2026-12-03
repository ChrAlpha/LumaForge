import type { RecipeRgb } from '@lumaforge/luma-color-runtime'
import { displaySrgbToOklch } from '@lumaforge/luma-color-runtime'
import { ArrowRight, Pipette, Trash2, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import { Input } from '~/components/ui/input'
import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import { useRecipeEditor } from '../../../hooks/useRecipeEditor'
import {
  RECIPE_POINT_LIMIT,
  recipeTargetOklch,
} from '../../../services/look/recipe-draft'
import type { RawToolCommands } from '../../RawWorkflowContext'
import { useRawWorkflowContext } from '../../RawWorkflowContext'
import { handLostFocusTo } from '../../shared/focus-handoff'
import {
  LOOK_SECTION_ACTION,
  LOOK_SECTION_PAINT,
} from '../../shared/look-section-paint'
import { DesktopAdjustRow } from '../DesktopAdjustRow'

const paint = LOOK_SECTION_PAINT.pointer

function swatch(rgb: RecipeRgb) {
  const [r, g, b] = rgb.map((value) => Math.round(value * 255))
  return `rgb(${r} ${g} ${b})`
}

/** Why the stage cannot be picked from now, or null. */
function usePickReason(points: number, disabled: boolean): string | null {
  const { t } = useI18n()
  const { hasImage, transform } = useRawWorkflowContext()
  if (disabled) return t('raw.look.held')
  if (!hasImage) return t('raw.look.recipe.noPhoto')
  if (transform?.active || transform?.showOverlay)
    return t('raw.look.recipe.transform')
  if (points >= RECIPE_POINT_LIMIT)
    return t('raw.look.recipe.limit', { count: RECIPE_POINT_LIMIT })
  return null
}

/**
 * A recipe look's Recipe section on the desktop look card: its name, its
 * points (the picked color and what it becomes), and the selected point's
 * target as OKLCH lightness, chroma and hue, each resting at the picked
 * color. "Pick from photo" asks the stage for a click on the photo and adds
 * the color the look receives there.
 */
export function RecipeSection({
  commands,
  disabled,
}: {
  commands: Pick<RawToolCommands, 'onRecipeEdit' | 'onRecipeSample'>
  /** Looks cannot change now (an export runs or holds the preview). */
  disabled: boolean
}) {
  const { t } = useI18n()
  const titleId = useId()
  const reasonId = useId()
  const editor = useRecipeEditor(commands)
  const { draft } = editor
  const [name, setName] = useState(draft?.title ?? '')
  useEffect(() => setName(draft?.title ?? ''), [draft?.title])
  const reason = usePickReason(draft?.points.length ?? 0, disabled)
  // A pick the stage waits on ends once picking is off, and is asked again
  // when it answers.
  const pickable = useRef(reason === null)
  pickable.current = reason === null
  const { cancelPick: endPick, picking: waiting } = editor
  useEffect(() => {
    if (waiting && reason !== null) endPick()
  }, [waiting, reason, endPick])
  // The stage held focus while it waited; it comes back to Pick.
  const pickRef = useRef<HTMLButtonElement>(null)
  const wasPicking = useRef(waiting)
  useLayoutEffect(() => {
    if (wasPicking.current && !waiting) handLostFocusTo(pickRef.current)
    wasPicking.current = waiting
  }, [waiting])

  // Escape ends a pick the stage is waiting on.
  const { picking, cancelPick } = editor
  useEffect(() => {
    if (!picking) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancelPick()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking, cancelPick])

  if (!draft) return null
  const selected =
    editor.selected !== null ? draft.points[editor.selected] : undefined
  const target = selected ? recipeTargetOklch(selected) : null
  const source = selected ? displaySrgbToOklch(selected.source) : null

  return (
    <section
      aria-labelledby={titleId}
      data-raw-look-recipe
      className="grid gap-2"
    >
      <h4 id={titleId} className={clsxm('m-0', paint.title)}>
        {t('raw.look.recipe.title')}
      </h4>
      <p className={clsxm('m-0', paint.text)}>{t('raw.look.recipe.hint')}</p>
      <label className={clsxm('grid gap-1', paint.text)}>
        {t('raw.look.recipe.name')}
        <Input
          value={name}
          disabled={disabled}
          data-raw-look-recipe-name
          // The recipe takes the name as it is typed, so it has landed by
          // the time Keep is in reach. A blank name is never its name:
          // leaving the field puts the name back.
          onChange={(event) => {
            setName(event.target.value)
            editor.rename(event.target.value)
          }}
          onBlur={() => setName(draft.title)}
          inputClassName="h-8 text-[0.78rem]"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {editor.picking ? (
          <button
            type="button"
            data-raw-look-recipe-action="cancel-pick"
            onClick={editor.cancelPick}
            className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
          >
            <X aria-hidden="true" />
            {t('raw.look.recipe.cancelPick')}
          </button>
        ) : (
          <button
            ref={pickRef}
            type="button"
            data-raw-look-recipe-action="pick"
            disabled={disabled || reason !== null}
            aria-describedby={reason ? reasonId : undefined}
            onClick={() => editor.startPick(() => pickable.current)}
            className={clsxm(LOOK_SECTION_ACTION, paint.action, paint.quiet)}
          >
            <Pipette aria-hidden="true" />
            {t('raw.look.recipe.pick')}
          </button>
        )}
        {reason && !editor.picking && (
          <span id={reasonId} className={paint.text}>
            {reason}
          </span>
        )}
      </div>
      <p role="status" className={clsxm('m-0', paint.text)}>
        {editor.picking ? t('raw.look.recipe.picking') : ''}
      </p>
      {draft.points.length === 0 ? (
        <p className={clsxm('m-0', paint.text)}>{t('raw.look.recipe.empty')}</p>
      ) : (
        <ul
          aria-label={t('raw.look.recipe.points')}
          className="m-0 grid list-none gap-0.5 p-0"
        >
          {draft.points.map((point, index) => {
            const label = t('raw.look.recipe.point', { index: index + 1 })
            return (
              <li
                key={index}
                className="flex min-w-0 items-center gap-1"
                data-raw-look-recipe-point={index}
              >
                <button
                  type="button"
                  aria-pressed={editor.selected === index}
                  disabled={disabled}
                  onClick={() => editor.select(index)}
                  className={clsxm(
                    'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-[0.72rem] text-lf-on-surface/80 transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 disabled:opacity-45',
                    editor.selected === index
                      ? 'bg-[oklch(0.96_0.006_255/0.08)] text-lf-on-surface'
                      : 'enabled:hover:bg-[oklch(0.96_0.006_255/0.05)]',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_oklch(0.96_0.006_255/0.18)]"
                    style={{ background: swatch(point.source) }}
                  />
                  <ArrowRight
                    aria-hidden="true"
                    className="size-3 shrink-0 text-lf-on-surface/50"
                  />
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_oklch(0.96_0.006_255/0.18)]"
                    style={{ background: swatch(point.target) }}
                  />
                  <span className="truncate">{label}</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t('raw.look.recipe.remove', {
                    index: index + 1,
                  })}
                  title={t('raw.look.recipe.remove', { index: index + 1 })}
                  onClick={() => editor.remove(index)}
                  className="inline-grid size-8 shrink-0 place-items-center rounded-md text-lf-on-surface/55 hover:bg-[oklch(0.96_0.006_255/0.06)] hover:text-lf-on-surface focus-visible:outline-2 focus-visible:outline-lf-green disabled:opacity-45 [&_svg]:size-3.5"
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {selected && target && source && editor.selected !== null && (
        <div
          role="group"
          aria-label={t('raw.look.recipe.point', {
            index: editor.selected + 1,
          })}
          data-raw-look-recipe-target
          className="grid gap-0.5"
        >
          <p
            className={clsxm('m-0 flex items-center gap-2 px-1.5', paint.text)}
          >
            <span
              aria-hidden="true"
              className="size-4 rounded-[4px] shadow-[inset_0_0_0_1px_oklch(0.96_0.006_255/0.18)]"
              style={{ background: swatch(selected.source) }}
            />
            {t('raw.look.recipe.picked')}
            <ArrowRight
              aria-hidden="true"
              className="size-3 text-lf-on-surface/50"
            />
            <span
              aria-hidden="true"
              className="size-4 rounded-[4px] shadow-[inset_0_0_0_1px_oklch(0.96_0.006_255/0.18)]"
              style={{ background: swatch(selected.target) }}
            />
            {t('raw.look.recipe.becomes')}
          </p>
          <DesktopAdjustRow
            label={t('raw.look.recipe.lightness')}
            value={round(target.l * 100, 1)}
            neutral={round(source.l * 100, 1)}
            min={0}
            max={100}
            step={0.5}
            disabled={disabled}
            formatValue={(value) => value.toFixed(1)}
            onChange={(value) =>
              editor.setTarget(editor.selected!, {
                ...target,
                l: value / 100,
              })
            }
          />
          <DesktopAdjustRow
            label={t('raw.look.recipe.chroma')}
            value={round(target.c * 100, 1)}
            neutral={round(source.c * 100, 1)}
            min={0}
            max={37}
            step={0.5}
            disabled={disabled}
            formatValue={(value) => value.toFixed(1)}
            onChange={(value) =>
              editor.setTarget(editor.selected!, {
                ...target,
                c: value / 100,
              })
            }
          />
          <DesktopAdjustRow
            label={t('raw.look.recipe.hue')}
            value={round(target.h, 0)}
            neutral={round(source.h, 0)}
            min={0}
            max={359}
            step={1}
            disabled={disabled}
            formatValue={(value) => `${value.toFixed(0)}°`}
            onChange={(value) =>
              editor.setTarget(editor.selected!, { ...target, h: value })
            }
          />
        </div>
      )}
    </section>
  )
}

function round(value: number, places: number) {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}
