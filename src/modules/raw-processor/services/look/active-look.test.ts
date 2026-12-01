import { describe, expect, it } from 'vitest'

import { testActiveLook } from '../../test-support/builders'
import { lookPageState } from './active-look'

describe('the look page state', () => {
  it('says where the look stands against the library', () => {
    const candidate = testActiveLook()
    expect(lookPageState(candidate)).toMatchObject({
      standing: 'candidate',
      libraryId: null,
      hdrRendition: false,
    })
    if (candidate.state.kind !== 'look') throw new Error('look')
    const id = candidate.state.record.look_sha256
    expect(lookPageState(testActiveLook({ libraryId: id }))).toMatchObject({
      standing: 'kept',
      libraryId: id,
      lookSha256: id,
    })
    expect(
      lookPageState(testActiveLook({ libraryId: 'f'.repeat(64) })),
    ).toMatchObject({ standing: 'changed', libraryId: 'f'.repeat(64) })
  })

  it('has no identity or renditions while the contract is pending', () => {
    expect(lookPageState(testActiveLook({ contract: null }))).toMatchObject({
      lookSha256: null,
      hdrRendition: null,
    })
  })
})
