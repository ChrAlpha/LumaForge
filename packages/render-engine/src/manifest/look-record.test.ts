import { describe, expect, it } from 'vitest'

import { tableLook } from './look.fixture'
import { fingerprintLook, lookIdentity } from './look-identity'
import type { LookRecord } from './look-record'
import { parseLookRecord } from './look-record'
import { fileLookSource } from './look-source'

const identity = lookIdentity(tableLook())
const record: LookRecord = {
  schema: 'lumaforge.look.v1',
  look_sha256: fingerprintLook(identity),
  title: 'Identity',
  identity,
  provenance: {
    source: fileLookSource('identity.cube', 'a'.repeat(64)),
    contract_source: 'user',
    assumptions: ['input-range-assumed-full'],
  },
}

describe('parseLookRecord', () => {
  it('reads provenance separately from the hash', () => {
    const renamed = { ...record, title: 'Another title' }
    expect(parseLookRecord(renamed)).toEqual({ ok: true, record: renamed })
  })

  it('checks the source, assumptions, identity hash and table shape independently', () => {
    for (const changed of [
      { ...record, look_sha256: 'a'.repeat(64) },
      { ...record, provenance: { ...record.provenance, source: {} } },
      {
        ...record,
        provenance: { ...record.provenance, assumptions: ['full'] },
      },
      ...[{ size: 19 }, { data_length: 1 }, { domain_max: [0, 0, 0] }].map(
        (fields) => {
          const invalid = {
            ...identity,
            operator: { ...identity.operator, ...fields },
          } as typeof identity
          return {
            ...record,
            identity: invalid,
            look_sha256: fingerprintLook(invalid),
          }
        },
      ),
    ])
      expect(parseLookRecord(changed).ok).toBe(false)
  })
})

it('binds the Adobe profile origin and LumaForge display base to the file format', () => {
  const adobe = {
    ...record,
    provenance: {
      source: fileLookSource('profile.xmp', 'b'.repeat(64), 'adobe-xmp'),
      contract_source: 'format-rule',
      authored_for: 'adobe-camera-raw',
      base_rendering: 'linear-clip-srgb',
      assumptions: [],
    },
  }
  expect(parseLookRecord(adobe)).toEqual({ ok: true, record: adobe })
  for (const change of [
    { source: record.provenance.source },
    { authored_for: undefined },
    { base_rendering: undefined },
    { contract_source: 'user' },
  ])
    expect(
      parseLookRecord({
        ...adobe,
        provenance: { ...adobe.provenance, ...change },
      }).ok,
    ).toBe(false)
})
