import type { MessageKey } from '~/lib/i18n'

import type { LookPageState } from './active-look'

/**
 * One fact the look page states, as both surfaces show it. A value is the
 * text itself or, when the page says it in words, the key of those words.
 */
export interface LookPageFact {
  readonly id:
    | 'source'
    | 'version'
    | 'format'
    | 'source-sha256'
    | 'license'
    | 'catalog'
    | 'identity'
    | 'renditions'
  readonly term: MessageKey
  readonly value: string | { readonly key: MessageKey }
  /** The full text when the value shows a part of it. */
  readonly title?: string
  /** A digest, set in a monospaced face. */
  readonly mono?: boolean
  /** The text a copy button writes. */
  readonly copy?: string
}

/** The short form of a digest a person compares by eye. */
export function shortDigest(sha256: string): string {
  return sha256.slice(0, 12)
}

/**
 * The short identity of each listed look whose title another listed look
 * shares, as its page shows it: what tells same-title rows apart. A title
 * no other row has needs none.
 */
export function sharedTitleIdentities(
  entries: readonly {
    readonly lookSha256: string
    readonly title: string | null
  }[],
): ReadonlyMap<string, string> {
  const counts = new Map<string, number>()
  for (const { title } of entries)
    if (title !== null) counts.set(title, (counts.get(title) ?? 0) + 1)
  return new Map(
    entries
      .filter(({ title }) => title !== null && counts.get(title)! > 1)
      .map(({ lookSha256 }) => [lookSha256, shortDigest(lookSha256)]),
  )
}

/**
 * What the look page states about the active look, one fact per row so
 * none is cut off: where it comes from (a file, its format and bytes; or a
 * catalog entry, its version, license and catalog), its identity and its
 * renditions.
 */
export function lookPageFacts(page: LookPageState): LookPageFact[] {
  const { source } = page
  const origin: LookPageFact[] =
    source.kind === 'file'
      ? [
          {
            id: 'source',
            term: 'raw.look.source',
            value: source.filename,
            title: source.filename,
          },
          { id: 'format', term: 'raw.look.format', value: page.format },
          {
            id: 'source-sha256',
            term: 'raw.look.sourceSha256',
            value: shortDigest(source.sha256),
            title: source.sha256,
            mono: true,
          },
        ]
      : [
          {
            id: 'source',
            term: 'raw.look.source',
            value: source.entry_id,
            title: source.entry_id,
          },
          {
            id: 'version',
            term: 'raw.look.version',
            value: source.entry_version,
          },
          { id: 'license', term: 'raw.look.license', value: source.license },
          source.catalog_url
            ? {
                id: 'catalog',
                term: 'raw.look.catalog',
                value: new URL(source.catalog_url).host,
                title: source.catalog_url,
              }
            : {
                id: 'catalog',
                term: 'raw.look.catalog',
                value: { key: 'raw.look.entryDirect' },
                title: source.entry_url,
              },
        ]
  const identity: LookPageFact = page.lookSha256
    ? {
        id: 'identity',
        term: 'raw.look.identity',
        value: shortDigest(page.lookSha256),
        title: page.lookSha256,
        mono: true,
        copy: page.lookSha256,
      }
    : {
        id: 'identity',
        term: 'raw.look.identity',
        value: { key: 'raw.look.pending' },
      }
  return [
    ...origin,
    identity,
    ...(page.hdrRendition === null
      ? []
      : [
          {
            id: 'renditions',
            term: 'raw.look.renditions',
            value: {
              key: page.hdrRendition ? 'raw.look.sdrHdr' : 'raw.look.sdrOnly',
            },
          } satisfies LookPageFact,
        ]),
  ]
}
