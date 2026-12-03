import type { LookRecord } from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import type { LibraryEntry } from '~/lib/looks/look-library'

import type { LookLibraryView } from '../../hooks/stages/look/useLookLibraryView'
import type { UseOnlineLutSourcesResult } from '../../hooks/useOnlineLutSources'
import type { LookPageState } from '../../services/look/active-look'
import {
  buildLookStripItems,
  getAppliedStripKey,
  humanizeLutFamily,
  isLookEntryApplied,
} from './mobile-look-strip'

type Entry = UseOnlineLutSourcesResult['state']['entries'][number]
type Resource = UseOnlineLutSourcesResult['state']['resources'][number]

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const LOOK_1 = '1'.repeat(64)
const LOOK_2 = '2'.repeat(64)

function resource(id: string, label: string): Resource {
  return {
    id,
    url: `https://${id}.example.com/catalog.json`,
    type: 'catalog',
    label,
    fromQuery: false,
  }
}

function entry(
  id: string,
  resourceId: string,
  sha256: string,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    resourceId,
    title: id,
    sourceUrl: `https://example.com/${id}.json`,
    sourceType: 'catalog-entry',
    catalogUrl: 'https://example.com/catalog.json',
    version: '1.0.0',
    license: 'CC0-1.0',
    cube: { url: `https://example.com/${id}.cube`, sha256 },
    tags: [],
    ...extra,
  }
}

/** The active look's page: a file whose bytes hash to `sourceSha256`. */
function page(
  sourceSha256: string,
  overrides: Partial<LookPageState> = {},
): LookPageState {
  return {
    title: 'Film',
    standing: 'candidate',
    libraryId: null,
    format: 'cube',
    source: {
      kind: 'file',
      format: 'cube',
      filename: 'film.cube',
      sha256: sourceSha256,
    },
    lookSha256: LOOK_1,
    hdrRendition: false,
    ...overrides,
  }
}

function kept(lookSha256: string, title: string): LibraryEntry {
  return {
    lookSha256,
    title,
    state: 'ok',
    record: { title } as LookRecord,
    addedAt: 0,
  }
}

const EMPTY: LookLibraryView = { status: 'ready', entries: [] }

function kinds(items: ReturnType<typeof buildLookStripItems>) {
  return items.map((item) =>
    item.kind === 'group'
      ? `${item.label ?? '-'}@${item.resourceId}[${item.entries.map((e) => e.entry.id).join(',')}]`
      : item.kind === 'library'
        ? `library[${item.entries.map((e) => e.title).join(',')}]`
        : item.kind,
  )
}

function appliedKeys(items: ReturnType<typeof buildLookStripItems>) {
  return items.flatMap((item) =>
    item.kind === 'original'
      ? item.applied
        ? [item.key]
        : []
      : item.kind === 'active'
        ? [item.key]
        : item.kind === 'library' || item.kind === 'group'
          ? item.entries.filter((e) => e.applied).map((e) => e.key)
          : [],
  )
}

describe('humanizeLutFamily', () => {
  it('keeps a short first token uppercase and title-cases a longer one', () => {
    expect(humanizeLutFamily('arri-look-library')).toBe('ARRI')
    expect(humanizeLutFamily('fujifilm-film-simulation')).toBe('Fujifilm')
    expect(humanizeLutFamily('FUJIFILM-FILM-SIMULATION')).toBe('Fujifilm')
    expect(humanizeLutFamily('kodak_print')).toBe('Kodak')
    expect(humanizeLutFamily('Print Film')).toBe('Print')
    expect(humanizeLutFamily('sony')).toBe('SONY')
    expect(humanizeLutFamily('3d')).toBe('3D')
  })

  it('has no label for a missing or empty family', () => {
    expect(humanizeLutFamily(undefined)).toBeNull()
    expect(humanizeLutFamily(null)).toBeNull()
    expect(humanizeLutFamily('')).toBeNull()
    expect(humanizeLutFamily('  ')).toBeNull()
    expect(humanizeLutFamily('-')).toBeNull()
  })
})

describe('buildLookStripItems', () => {
  const build = (input: Partial<Parameters<typeof buildLookStripItems>[0]>) =>
    buildLookStripItems({
      resources: [],
      entries: [],
      page: null,
      library: EMPTY,
      ...input,
    })

  it('orders Original, then every source in source order, then Import', () => {
    const items = build({
      resources: [resource('one', 'One'), resource('two', 'Two')],
      entries: [
        entry('b1', 'two', SHA_B),
        entry('a1', 'one', SHA_A),
        entry('a2', 'one', SHA_A),
      ],
    })
    // Family-less entries fall back to their source label.
    expect(kinds(items)).toEqual([
      'original',
      'One@one[a1,a2]',
      'Two@two[b1]',
      'import',
      'recipe',
    ])
    // No look: the Original is applied.
    expect(appliedKeys(items)).toEqual(['original'])
  })

  it('draws no divider for a lone family-less group, and skips empty sources', () => {
    const items = build({
      resources: [resource('one', 'One'), resource('empty', 'Empty')],
      entries: [entry('a1', 'one', SHA_A)],
    })
    expect(kinds(items)).toEqual(['original', '-@one[a1]', 'import', 'recipe'])
  })

  it('groups consecutive entries by their humanized family, one divider each', () => {
    const items = build({
      resources: [resource('one', 'LumaForge Profiles')],
      entries: [
        entry('a1', 'one', SHA_A, { family: 'arri-look-library' }),
        entry('a2', 'one', SHA_A, { family: 'arri-look-library' }),
        entry('f1', 'one', SHA_A, { family: 'fujifilm-film-simulation' }),
        entry('f2', 'one', SHA_A, { family: 'fujifilm-film-simulation' }),
        entry('n1', 'one', SHA_A),
        // Two slugs that read the same stay one group when they meet.
        entry('a3', 'one', SHA_A, { family: 'arri-legacy' }),
        entry('a4', 'one', SHA_A, { family: 'arri-look-library' }),
      ],
    })
    expect(kinds(items)).toEqual([
      'original',
      'ARRI@one[a1,a2]',
      'Fujifilm@one[f1,f2]',
      'LumaForge Profiles@one[n1]',
      'ARRI@one[a3,a4]',
      'import',
      'recipe',
    ])
    // Keys stay unique when a family label comes back later in the list.
    const keys = items.map((item) => item.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('labels a lone group that has a family', () => {
    const items = build({
      resources: [resource('one', 'LumaForge Profiles')],
      entries: [entry('a1', 'one', SHA_A, { family: 'arri-look-library' })],
    })
    expect(kinds(items)).toEqual([
      'original',
      'ARRI@one[a1]',
      'import',
      'recipe',
    ])
  })

  it("lists the library's readable looks after the Original, and keeps a lone catalog labelled after them", () => {
    const items = build({
      resources: [resource('one', 'One')],
      entries: [entry('a1', 'one', SHA_A)],
      library: {
        status: 'ready',
        entries: [
          kept(LOOK_2, 'Newest'),
          {
            lookSha256: '3'.repeat(64),
            title: null,
            state: 'needs-newer',
            sourceAvailable: true,
          },
          kept(LOOK_1, 'Older'),
        ],
      },
    })
    expect(kinds(items)).toEqual([
      'original',
      'library[Newest,Older]',
      'One@one[a1]',
      'import',
      'recipe',
    ])
    // A library that is not open lists nothing here.
    expect(kinds(build({ library: { status: 'unavailable' } }))).toEqual([
      'original',
      'import',
      'recipe',
    ])
  })

  it('marks the library look the active look stands for, kept or under a contract on trial, and no catalog entry beside it', () => {
    const library: LookLibraryView = {
      status: 'ready',
      entries: [kept(LOOK_2, 'Other'), kept(LOOK_1, 'Film')],
    }
    for (const standing of ['kept', 'changed'] as const) {
      const items = build({
        resources: [resource('one', 'One')],
        // The catalog lists the same asset the library look came from.
        entries: [entry('a1', 'one', SHA_A)],
        library,
        page: page(SHA_A, { standing, libraryId: LOOK_1 }),
      })
      expect(appliedKeys(items)).toEqual([`library:${LOOK_1}`])
      expect(getAppliedStripKey(items)).toBe(`library:${LOOK_1}`)
    }
  })

  it('marks the one catalog entry a candidate came from, with no tile of its own', () => {
    const items = build({
      resources: [resource('one', 'One')],
      // A catalog can list one asset twice; one tile reads as applied.
      entries: [
        entry('a1', 'one', SHA_A),
        entry('b1', 'one', SHA_B),
        entry('b2', 'one', SHA_B),
      ],
      page: page(SHA_B.toUpperCase()),
    })
    expect(kinds(items)).toEqual([
      'original',
      '-@one[a1,b1,b2]',
      'import',
      'recipe',
    ])
    expect(appliedKeys(items)).toEqual(['one:b1'])
  })

  it('gives a candidate no other tile stands for its own tile, named by where it stands', () => {
    const items = build({
      resources: [resource('one', 'One')],
      entries: [entry('a1', 'one', SHA_A)],
      page: page(SHA_B),
    })
    expect(kinds(items)).toEqual([
      'original',
      'active',
      'One@one[a1]',
      'import',
      'recipe',
    ])
    expect(items[1]).toEqual({
      kind: 'active',
      key: 'active',
      title: 'Film',
      standing: 'candidate',
    })
    expect(appliedKeys(items)).toEqual(['active'])
    // A kept look the listing does not hold yet keeps a tile too.
    const opening = build({
      page: page(SHA_B, { standing: 'kept', libraryId: LOOK_1 }),
      library: { status: 'opening' },
    })
    expect(opening[1]).toMatchObject({ kind: 'active', standing: 'kept' })
  })
})

describe('isLookEntryApplied', () => {
  it('matches by SHA-256 only', () => {
    const a = entry('a1', 'one', SHA_A)
    expect(isLookEntryApplied(a, SHA_A, null)).toBe(true)
    expect(isLookEntryApplied(a, SHA_B, null)).toBe(false)
    expect(isLookEntryApplied(a, null, null)).toBe(false)
  })

  it('matches an entry without a declared hash only through its recorded load', () => {
    const direct = entry('direct', 'one', '', { sourceType: 'direct-cube' })
    expect(isLookEntryApplied(direct, SHA_A, null)).toBe(false)
    expect(
      isLookEntryApplied(direct, SHA_A, { entryId: 'direct', sha256: SHA_A }),
    ).toBe(true)
    expect(
      isLookEntryApplied(direct, SHA_A, { entryId: 'direct', sha256: SHA_B }),
    ).toBe(false)
    expect(
      isLookEntryApplied(direct, SHA_A, { entryId: 'other', sha256: SHA_A }),
    ).toBe(false)
  })
})
