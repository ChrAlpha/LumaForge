import { lookSourceSha256 } from '@lumaforge/render-engine/manifest'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import type {
  OnlineLutLoadedEntry,
  UseOnlineLutSourcesResult,
} from '../../hooks/useOnlineLutSources'
import type { LookPageState } from '../../services/look/active-look'

type OnlineEntry = UseOnlineLutSourcesResult['state']['entries'][number]
type OnlineResource = UseOnlineLutSourcesResult['state']['resources'][number]

export type LookStripItem =
  | { kind: 'original'; key: 'original'; applied: boolean }
  /**
   * The active look when no other tile stands for it: a candidate, or a
   * library look while the library's listing does not hold it.
   */
  | {
      kind: 'active'
      key: 'active'
      title: string
      standing: LookPageState['standing']
    }
  /** The looks the library keeps, newest first. */
  | { kind: 'library'; key: 'library'; entries: LookStripLibraryItem[] }
  | {
      kind: 'group'
      key: string
      resourceId: string
      /**
       * The slim divider label before the group: the humanized family, or
       * the source label for entries without one. Null for a lone
       * family-less group, which has nothing to tell apart.
       */
      label: string | null
      entries: LookStripEntryItem[]
    }
  | { kind: 'import'; key: 'import' }
  | { kind: 'recipe'; key: 'new-recipe' }

export interface LookStripLibraryItem {
  key: string
  lookSha256: string
  title: string
  applied: boolean
}

export interface LookStripEntryItem {
  key: string
  entry: OnlineEntry
  applied: boolean
}

function sameSha(a: string | null | undefined, b: string | null | undefined) {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase())
}

/**
 * A catalog entry stands for the active look when its cube's SHA-256 is the
 * look's source. An entry without a declared hash (a direct .cube URL)
 * matches only the load the LUT sources recorded for it.
 */
export function isLookEntryApplied(
  entry: OnlineEntry,
  sourceSha256: string | null,
  loaded: OnlineLutLoadedEntry | null | undefined,
) {
  if (!sourceSha256) return false
  if (entry.cube.sha256) return sameSha(entry.cube.sha256, sourceSha256)
  return loaded?.entryId === entry.id && sameSha(loaded.sha256, sourceSha256)
}

/**
 * Whether the library's listing holds the look the active look stands for,
 * readably: then its library entry is the active look's one place in a list,
 * the applied strip tile and the applied sheet row alike.
 */
export function isActiveLookListed(
  page: LookPageState | null,
  library: LookLibraryView,
): boolean {
  return (
    library.status === 'ready' &&
    page?.libraryId != null &&
    library.entries.some(
      (entry) => entry.state === 'ok' && entry.lookSha256 === page.libraryId,
    )
  )
}

function resourceLabel(resource: OnlineResource) {
  return resource.label || resource.url
}

/**
 * A family slug (`arri-look-library`, `fujifilm-film-simulation`) reads as
 * its first token: kept uppercase when it is a short mark of four letters
 * or fewer (ARRI), title case otherwise (Fujifilm). Null when the slug has
 * no token to show.
 */
export function humanizeLutFamily(
  family: string | null | undefined,
): string | null {
  const token = family?.trim().split(/[\s_-]+/)[0]
  if (!token) return null
  if (token.length <= 4) return token.toUpperCase()
  return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase()
}

function catalogGroups(
  resources: readonly OnlineResource[],
  entries: readonly OnlineEntry[],
  appliedEntry: (entry: OnlineEntry) => boolean,
) {
  const groups: Extract<LookStripItem, { kind: 'group' }>[] = []
  const familyLabelled = new Set<string>()
  for (const resource of resources) {
    const sourceLabel = resourceLabel(resource)
    let current: (typeof groups)[number] | null = null
    for (const entry of entries) {
      if (entry.resourceId !== resource.id) continue
      const family = humanizeLutFamily(entry.family)
      const label = family ?? sourceLabel
      const item: LookStripEntryItem = {
        key: `${resource.id}:${entry.id}`,
        entry,
        applied: appliedEntry(entry),
      }
      if (current && current.label === label) {
        current.entries.push(item)
      } else {
        current = {
          kind: 'group',
          key: `group:${resource.id}:${entry.id}`,
          resourceId: resource.id,
          label,
          entries: [item],
        }
        groups.push(current)
      }
      if (family) familyLabelled.add(current.key)
    }
  }
  return { groups, familyLabelled }
}

/**
 * Strip order: Original; the active look when no other tile stands for it;
 * the looks the library keeps, newest first; every online source's entries
 * in source order; then Import look. Consecutive entries of one source that
 * share a family label form a group with one divider before it; entries
 * without a family take the source label instead.
 *
 * Exactly one tile reads as applied: the library look the active look
 * stands for (kept, or under a contract on trial), else the catalog entry
 * it came from, else the active look's own tile; Original without a look.
 */
export function buildLookStripItems(input: {
  resources: readonly OnlineResource[]
  entries: readonly OnlineEntry[]
  page: LookPageState | null
  library: LookLibraryView
  loaded?: OnlineLutLoadedEntry | null
}): LookStripItem[] {
  const { page } = input
  const kept =
    input.library.status === 'ready'
      ? input.library.entries.flatMap((entry) =>
          entry.state === 'ok'
            ? [{ lookSha256: entry.lookSha256, title: entry.record.title }]
            : [],
        )
      : []
  const libraryApplied = isActiveLookListed(page, input.library)
  const sourceSha256 =
    page && !libraryApplied ? lookSourceSha256(page.source) : null
  let entryApplied = false
  const { groups, familyLabelled } = catalogGroups(
    input.resources,
    input.entries,
    (entry) => {
      // One entry at most: a catalog can list the same asset twice.
      if (entryApplied) return false
      entryApplied = isLookEntryApplied(entry, sourceSha256, input.loaded)
      return entryApplied
    },
  )
  const activeTile = page !== null && !libraryApplied && !entryApplied
  // A lone family-less group has nothing to tell apart, unless a labelled
  // group sits right before it.
  if (
    groups.length === 1 &&
    !activeTile &&
    kept.length === 0 &&
    !familyLabelled.has(groups[0].key)
  ) {
    groups[0].label = null
  }

  const items: LookStripItem[] = [
    { kind: 'original', key: 'original', applied: page === null },
  ]
  if (page && activeTile) {
    items.push({
      kind: 'active',
      key: 'active',
      title: page.title,
      standing: page.standing,
    })
  }
  if (kept.length > 0) {
    items.push({
      kind: 'library',
      key: 'library',
      entries: kept.map((look) => ({
        key: `library:${look.lookSha256}`,
        lookSha256: look.lookSha256,
        title: look.title,
        applied: libraryApplied && look.lookSha256 === page?.libraryId,
      })),
    })
  }
  items.push(...groups)
  items.push({ kind: 'import', key: 'import' })
  items.push({ kind: 'recipe', key: 'new-recipe' })
  return items
}

/** The key of the tile that reads as applied, for scrolling it into view. */
export function getAppliedStripKey(items: readonly LookStripItem[]) {
  for (const item of items) {
    if (item.kind === 'original' && item.applied) return item.key
    if (item.kind === 'active') return item.key
    if (item.kind === 'library' || item.kind === 'group') {
      const applied = item.entries.find((entry) => entry.applied)
      if (applied) return applied.key
    }
  }
  return null
}
