import { describe, expect, it } from 'vitest'

import type { LookPageState } from './active-look'
import { lookPageFacts, sharedTitleIdentities } from './look-page-facts'

const filePage: LookPageState = {
  title: 'Warm Fade',
  standing: 'kept',
  libraryId: 'b'.repeat(64),
  format: 'cube',
  source: {
    kind: 'file',
    format: 'cube',
    filename: 'warm.cube',
    sha256: 'c'.repeat(64),
  },
  lookSha256: 'b'.repeat(64),
  hdrRendition: true,
}

const catalogSource = {
  kind: 'catalog' as const,
  catalog_url: 'https://profiles.example.com/catalog.json',
  entry_url: 'https://profiles.example.com/entries/portra.json',
  entry_id: 'portra-400',
  entry_version: '2.1.0',
  license: 'CC0-1.0',
  asset_sha256: 'e'.repeat(64),
}

describe('lookPageFacts', () => {
  it('states a file look by its file, format and bytes, then its identity and renditions', () => {
    expect(lookPageFacts(filePage)).toEqual([
      {
        id: 'source',
        term: 'raw.look.source',
        value: 'warm.cube',
        title: 'warm.cube',
      },
      { id: 'format', term: 'raw.look.format', value: 'cube' },
      {
        id: 'source-sha256',
        term: 'raw.look.sourceSha256',
        value: 'c'.repeat(12),
        title: 'c'.repeat(64),
        mono: true,
      },
      {
        id: 'identity',
        term: 'raw.look.identity',
        value: 'b'.repeat(12),
        title: 'b'.repeat(64),
        mono: true,
        copy: 'b'.repeat(64),
      },
      {
        id: 'renditions',
        term: 'raw.look.renditions',
        value: { key: 'raw.look.sdrHdr' },
      },
    ])
  })

  it('states a catalog look by its entry, version, license and catalog host, each on its own row', () => {
    const facts = lookPageFacts({
      ...filePage,
      source: catalogSource,
      hdrRendition: false,
    })
    expect(facts.map((fact) => [fact.id, fact.value])).toEqual([
      ['source', 'portra-400'],
      ['version', '2.1.0'],
      ['license', 'CC0-1.0'],
      ['catalog', 'profiles.example.com'],
      ['identity', 'b'.repeat(12)],
      ['renditions', { key: 'raw.look.sdrOnly' }],
    ])
    expect(facts.find((fact) => fact.id === 'catalog')?.title).toBe(
      catalogSource.catalog_url,
    )
  })

  it('says a directly opened entry was opened directly, and a look waiting for its contract has no identity or renditions yet', () => {
    const facts = lookPageFacts({
      ...filePage,
      standing: 'candidate',
      libraryId: null,
      lookSha256: null,
      hdrRendition: null,
      source: { ...catalogSource, catalog_url: null },
    })
    expect(facts.find((fact) => fact.id === 'catalog')).toEqual({
      id: 'catalog',
      term: 'raw.look.catalog',
      value: { key: 'raw.look.entryDirect' },
      title: catalogSource.entry_url,
    })
    expect(facts.find((fact) => fact.id === 'identity')).toEqual({
      id: 'identity',
      term: 'raw.look.identity',
      value: { key: 'raw.look.pending' },
    })
    expect(facts.some((fact) => fact.id === 'renditions')).toBe(false)
  })
})

describe('sharedTitleIdentities', () => {
  it('names the short identity of each row whose title another row has, and of no other', () => {
    const a = 'a'.repeat(64)
    const b = 'b'.repeat(64)
    const c = 'c'.repeat(64)
    expect(
      sharedTitleIdentities([
        { lookSha256: a, title: 'Warm' },
        { lookSha256: b, title: 'Warm' },
        { lookSha256: c, title: 'Cool' },
        { lookSha256: 'd'.repeat(64), title: null },
        { lookSha256: 'e'.repeat(64), title: null },
      ]),
    ).toEqual(
      new Map([
        [a, 'a'.repeat(12)],
        [b, 'b'.repeat(12)],
      ]),
    )
  })
})
