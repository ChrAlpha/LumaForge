import type { Translate } from '~/lib/i18n'

/** Parts read one after another, each closed as a sentence of the page's language. */
export function sentences(
  t: Translate,
  parts: ReadonlyArray<string | null | false>,
): string {
  return parts
    .filter((part): part is string => Boolean(part))
    .map((part) =>
      /[.。?？!！…]$/u.test(part)
        ? part
        : t('raw.look.sentence', { text: part }),
    )
    .join(' ')
}
