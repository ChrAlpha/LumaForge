import { describe, expect, it, vi } from 'vitest'

import type { LookAccess } from '~/lib/looks/look-access'
import type { LookVerifyAnswer } from '~/lib/looks/look-compile'
import type { LookLibrary, TakenArtifact } from '~/lib/looks/look-library'

import type { VerifyOrder } from './verify-look-file'
import { verifyFileAgainstKeptLook } from './verify-look-file'

const lookSha256 = 'a'.repeat(64)
const record = { look_sha256: lookSha256 } as never
const source = {
  filename: 'warm.cube',
  format: 'cube',
  bytes: new Uint8Array(1),
} as const
const taken = [{ artifact_sha256: 'b'.repeat(64) }] as TakenArtifact[]
const order: VerifyOrder = {
  lookSha256,
  file: new File([new Uint8Array([7, 8])], 'WARMFADE.CUBE'),
}
const answer: LookVerifyAnswer = {
  kind: 'refused',
  reason: 'unrecognized',
  targetId: null,
  message: 'No compile target recognizes this file.',
}

function access(library: Partial<LookLibrary> | null): LookAccess {
  return {
    engine: {} as LookAccess['engine'],
    access: async () => ({ kind: 'unavailable' }),
    library: async () => library as LookLibrary | null,
  }
}

describe('verifying a file against a kept look', () => {
  it('hands the verifier the stored look, the artifacts taken from it and the file, and writes nothing', async () => {
    const library = {
      readLook: vi.fn<LookLibrary['readLook']>(async () => ({
        record,
        source,
      })),
      takenFrom: vi.fn<LookLibrary['takenFrom']>(async () => taken),
      storeReport: vi.fn<LookLibrary['storeReport']>(),
      recordCompilation: vi.fn<LookLibrary['recordCompilation']>(),
    }
    const verify = vi.fn(async () => answer)
    const signal = new AbortController().signal
    const outcome = await verifyFileAgainstKeptLook(
      order,
      { looks: access(library), verify },
      signal,
    )
    expect(library.takenFrom).toHaveBeenCalledWith(lookSha256)
    expect(verify).toHaveBeenCalledWith(
      { record, source, bytes: new Uint8Array([7, 8]), taken },
      signal,
    )
    expect(outcome).toEqual({ ...answer, order })
    expect(library.storeReport).not.toHaveBeenCalled()
    expect(library.recordCompilation).not.toHaveBeenCalled()
  })

  it('measures nothing without the library or the look it holds', async () => {
    const verify = vi.fn(async () => answer)
    await expect(
      verifyFileAgainstKeptLook(order, { looks: access(null), verify }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'library', order })
    await expect(
      verifyFileAgainstKeptLook(order, {
        looks: access({
          readLook: async () => null,
          takenFrom: async () => [],
        }),
        verify,
      }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'missing', order })
    expect(verify).not.toHaveBeenCalled()
  })
})
