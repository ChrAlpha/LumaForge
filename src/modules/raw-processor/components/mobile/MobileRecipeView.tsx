import type { Oklch } from '@lumaforge/luma-color-runtime'
import { displaySrgbToOklch } from '@lumaforge/luma-color-runtime'
import { ArrowLeft, ArrowRight, Pipette, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { Input } from '~/components/ui/input'
import { clsxm } from '~/lib/cn'
import { useI18n } from '~/lib/i18n'

import { useRecipeEditor } from '../../hooks/useRecipeEditor'
import {
  useRecipePickControl,
  useRecipePickReason,
} from '../../hooks/useRecipePick'
import { recipeTargetOklch } from '../../services/look/recipe-draft'
import { RECIPE_TARGET_ROWS } from '../../services/look/recipe-target-rows'
import { useLookSettlingValue } from '../../state/look-settling.atoms'
import type { RawToolCommands } from '../RawWorkflowContext'
import { handLostFocusTo } from '../shared/focus-handoff'
import { RECIPE_SWATCH_CHIP, recipeSwatch } from '../shared/recipe-swatch'
import { AdjustSliderRow } from './AdjustSliderRow'

const pillClass =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lf-pill bg-[oklch(0.96_0.006_255/0.06)] px-3.5 text-[0.76rem] font-semibold text-lf-on-photo-ink transition-[background-color,translate] duration-[120ms] enabled:hover:bg-[oklch(0.96_0.006_255/0.1)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 enabled:active:translate-y-[0.5px] disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4'

/**
 * The Look deck's recipe view on the phone: the active recipe's name, its
 * points (the picked color beside what it becomes) and the selected
 * point's target as OKLCH lightness, chroma and hue rows resting at the
 * picked color. "Pick from photo" waits for a tap on the photo and adds the
 * color the look receives there. A list, so the photo stays above it.
 */
export function MobileRecipeView({
  commands,
  disabled,
  onClose,
}: {
  commands: Pick<RawToolCommands, 'onRecipeEdit' | 'onRecipeSample'>
  /** Looks cannot change now (an export runs or holds the preview). */
  disabled: boolean
  /** Back to the strip. */
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  const reasonId = useId()
  const backRef = useRef<HTMLButtonElement>(null)
  const editor = useRecipeEditor(commands)
  const { draft } = editor
  // Opened while a recipe edit or Keep made before it still settles (the
  // view closed and reopened, or came back after Export), the view waits
  // for it, so an edit made here starts from what it left.
  const settling = useLookSettlingValue()
  const [inherited, setInherited] = useState(settling !== null)
  useEffect(() => {
    if (settling === null) setInherited(false)
  }, [settling])
  const locked = disabled || inherited
  const [name, setName] = useState(draft?.title ?? '')
  useEffect(() => setName(draft?.title ?? ''), [draft?.title])
  const reason = useRecipePickReason(draft?.points.length ?? 0, locked)
  const pick = useRecipePickControl(editor, reason)
  const [scrubbing, setScrubbing] = useState<keyof Oklch | null>(null)

  // Entering the view swaps out the strip's control that had focus; the
  // back button takes it, so a keyboard user keeps a place. A pick waiting
  // when the view goes ends with it.
  const { cancelPick } = editor
  const endPick = useRef(cancelPick)
  endPick.current = cancelPick
  useEffect(() => {
    handLostFocusTo(backRef.current)
    return () => endPick.current()
  }, [])

  if (!draft) return null
  const selected =
    editor.selected !== null ? draft.points[editor.selected] : undefined
  const target = selected ? recipeTargetOklch(selected) : null
  const source = selected ? displaySrgbToOklch(selected.source) : null

  return (
    <section
      aria-labelledby={titleId}
      data-mobile-look-recipe
      className="flex h-full min-h-0 flex-col"
    >
      <header className="-mx-3.5 grid shrink-0 grid-cols-[44px_minmax(0,1fr)] items-center gap-1 border-b border-lf-on-photo-bord-soft pl-2 pr-3.5">
        <button
          ref={backRef}
          type="button"
          aria-label={t('raw.mobile.look.contractBackToLooks')}
          onClick={onClose}
          className="grid size-11 place-items-center rounded-md text-lf-on-photo-ink/72 transition-[color,translate] duration-[120ms] hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 active:translate-y-[0.5px]"
        >
          <ArrowLeft aria-hidden="true" className="size-[18px]" />
        </button>
        <h3
          id={titleId}
          className="m-0 min-w-0 truncate text-[0.86rem] font-semibold text-lf-on-photo-ink"
        >
          {t('raw.look.recipe.title')}
        </h3>
      </header>

      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pb-2 pt-3">
        <label className="grid gap-1 text-[0.74rem] text-lf-on-photo-ink/72">
          {t('raw.look.recipe.name')}
          <Input
            value={name}
            disabled={locked}
            data-raw-look-recipe-name
            // The recipe takes the name as it is typed; a blank name is never
            // its name, and leaving the field puts the name back.
            onChange={(event) => {
              setName(event.target.value)
              editor.rename(event.target.value)
            }}
            onBlur={() => setName(draft.title)}
            inputClassName="h-11 text-[0.86rem]"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {editor.picking ? (
            <button
              type="button"
              data-raw-look-recipe-action="cancel-pick"
              onClick={editor.cancelPick}
              className={pillClass}
            >
              <X aria-hidden="true" />
              {t('raw.look.recipe.cancelPick')}
            </button>
          ) : (
            <button
              ref={pick.pickRef}
              type="button"
              data-raw-look-recipe-action="pick"
              disabled={reason !== null}
              aria-describedby={reason ? reasonId : undefined}
              onClick={pick.startPick}
              className={pillClass}
            >
              <Pipette aria-hidden="true" />
              {t('raw.look.recipe.pick')}
            </button>
          )}
          {reason && !editor.picking && (
            <span
              id={reasonId}
              className="text-[0.74rem] leading-snug text-lf-on-photo-ink/62"
            >
              {reason}
            </span>
          )}
        </div>
        <p
          role="status"
          className="m-0 text-[0.74rem] leading-snug text-lf-on-photo-ink/72 empty:hidden"
        >
          {editor.picking ? t('raw.look.recipe.pickingTouch') : ''}
        </p>

        {draft.points.length === 0 ? (
          <p className="m-0 text-[0.74rem] text-lf-on-photo-ink/62">
            {t('raw.look.recipe.empty')}
          </p>
        ) : (
          <ul
            aria-label={t('raw.look.recipe.points')}
            className="m-0 grid list-none gap-1 p-0"
          >
            {draft.points.map((point, index) => (
              <li
                key={index}
                className="flex min-w-0 items-center gap-1"
                data-raw-look-recipe-point={index}
              >
                <button
                  type="button"
                  aria-pressed={editor.selected === index}
                  disabled={locked}
                  onClick={() => editor.select(index)}
                  className={clsxm(
                    'flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 text-left text-[0.8rem] text-lf-on-photo-ink/80 transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 disabled:opacity-45',
                    editor.selected === index
                      ? 'bg-[oklch(0.96_0.006_255/0.08)] text-lf-on-photo-ink'
                      : 'enabled:hover:bg-[oklch(0.96_0.006_255/0.05)]',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={clsxm('size-5', RECIPE_SWATCH_CHIP)}
                    style={{ background: recipeSwatch(point.source) }}
                  />
                  <ArrowRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-lf-on-photo-ink/50"
                  />
                  <span
                    aria-hidden="true"
                    className={clsxm('size-5', RECIPE_SWATCH_CHIP)}
                    style={{ background: recipeSwatch(point.target) }}
                  />
                  <span className="min-w-0 truncate">
                    {t('raw.look.recipe.point', { index: index + 1 })}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={t('raw.look.recipe.remove', { index: index + 1 })}
                  disabled={locked}
                  onClick={() => editor.remove(index)}
                  className="grid size-11 shrink-0 place-items-center rounded-md text-lf-on-photo-ink/55 enabled:hover:text-lf-on-photo-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lf-green/80 disabled:opacity-45 [&_svg]:size-4"
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </li>
            ))}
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
            {RECIPE_TARGET_ROWS.map((row) => (
              <AdjustSliderRow
                key={row.field}
                label={t(row.labelKey)}
                value={row.read(target)}
                neutral={row.read(source)}
                min={row.min}
                max={row.max}
                step={row.step}
                disabled={locked}
                formatValue={row.format}
                resetAriaLabel={t('raw.adjust.fieldResetAria', {
                  label: t(row.labelKey),
                })}
                activeScrub={scrubbing === row.field}
                siblingScrubbing={scrubbing !== null && scrubbing !== row.field}
                onChange={(value) =>
                  editor.setTarget(editor.selected!, row.write(target, value))
                }
                onScrubChange={(active) =>
                  setScrubbing(active ? row.field : null)
                }
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
