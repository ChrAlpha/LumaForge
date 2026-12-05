import { useMemo } from 'react'

import type { MessageKey } from '~/lib/i18n'
import { useI18n } from '~/lib/i18n'

/** What an Adjust row says: its label and its reset's accessible name. */
export interface AdjustRowCopy {
  label: string
  resetAriaLabel: string
}

/**
 * Each field's row copy, translated once per locale. A list renders on every
 * scrub step; its rows' words do not move with the value.
 */
export function useAdjustRowCopy<Key extends string>(
  fields: readonly { key: Key; labelKey: MessageKey }[],
): Record<Key, AdjustRowCopy> {
  const { t } = useI18n()
  return useMemo(
    () =>
      Object.fromEntries(
        fields.map((field) => {
          const label = t(field.labelKey)
          return [
            field.key,
            {
              label,
              resetAriaLabel: t('raw.adjust.fieldResetAria', { label }),
            },
          ]
        }),
      ) as Record<Key, AdjustRowCopy>,
    [fields, t],
  )
}
