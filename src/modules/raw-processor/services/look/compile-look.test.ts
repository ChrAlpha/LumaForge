import { describe, expect, it, vi } from 'vitest'

import { CardReadBackError, writeCardFile } from '~/lib/looks/card-delivery'
import type { LookAccess } from '~/lib/looks/look-access'
import type { LookCompileAnswer } from '~/lib/looks/look-compile'
import type { LookLibrary } from '~/lib/looks/look-library'

import { testCompiledArtifact } from '../../test-support/builders'
import type { CompiledOutcome, CompileOrder } from './compile-look'
import {
  compileKeptLook,
  sameCompileOrder,
  takeCompiledArtifact,
  writeCompiledToCard,
} from './compile-look'

vi.mock('~/lib/looks/card-delivery', async (original) => ({
  ...(await original<typeof import('~/lib/looks/card-delivery')>()),
  writeCardFile: vi.fn(),
}))

const order: CompileOrder = {
  lookSha256: 'a'.repeat(64),
  intensity: 0.7,
  targetId: 'adobe-rgbtable-xmp',
  options: { grid: 32 },
}
const record = { look_sha256: order.lookSha256 } as never
const source = {
  filename: 'warm.cube',
  format: 'cube',
  bytes: new Uint8Array(1),
} as const
const report = { report_sha256: 'r'.repeat(64) } as never
const artifact = testCompiledArtifact({
  filename: 'Warm-Fade.xmp',
  delivery: 'camera-raw-profiles',
})
const cardFile = testCompiledArtifact()

function access(library: Partial<LookLibrary> | null): LookAccess {
  return {
    engine: {} as LookAccess['engine'],
    access: async () => ({ kind: 'unavailable' }),
    library: async () => library as LookLibrary | null,
  }
}

function libraryFake(patch: Partial<LookLibrary> = {}) {
  return {
    readLook: vi.fn<LookLibrary['readLook']>(async () => ({ record, source })),
    storeReport: vi.fn<LookLibrary['storeReport']>(async () => {}),
    recordCompilation: vi.fn<LookLibrary['recordCompilation']>(async () => {}),
    claimCardName: vi.fn<LookLibrary['claimCardName']>(async () => true),
    ...patch,
  }
}

/** A library whose report writes the test reads back. */
function recordingLibrary() {
  const storeReport = vi.fn<LookLibrary['storeReport']>(async () => {})
  return { library: libraryFake({ storeReport }), storeReport }
}

describe('compiling a kept look', () => {
  it('rebuilds the stored look on the compiler, keeps its report and answers for the order', async () => {
    const library = libraryFake()
    const answer: LookCompileAnswer = { kind: 'compiled', report, artifact }
    const compile = vi.fn(async () => answer)
    const signal = new AbortController().signal
    const outcome = await compileKeptLook(
      order,
      { looks: access(library), compile },
      signal,
    )
    expect(compile).toHaveBeenCalledWith(
      {
        record,
        source,
        targetId: 'adobe-rgbtable-xmp',
        options: { grid: 32 },
        intensity: 0.7,
      },
      signal,
    )
    expect(library.storeReport).toHaveBeenCalledWith(report)
    expect(outcome).toEqual({ ...answer, order })
  })

  it('keeps the report of a refused compile, and none when nothing was measured', async () => {
    const { library, storeReport } = recordingLibrary()
    const refused: LookCompileAnswer = {
      kind: 'refused',
      reason: 'fidelity',
      message: 'Too far.',
      report,
    }
    await compileKeptLook(order, {
      looks: access(library),
      compile: async () => refused,
    })
    expect(storeReport).toHaveBeenCalledWith(report)

    storeReport.mockClear()
    await compileKeptLook(order, {
      looks: access(library),
      compile: async () => ({ ...refused, reason: 'rebuild', report: null }),
    })
    expect(storeReport).not.toHaveBeenCalled()
  })

  it('compiles nothing without the library or the stored look, and stands when the report finds no room', async () => {
    const compile = vi.fn()
    expect(
      await compileKeptLook(order, { looks: access(null), compile }),
    ).toEqual({ kind: 'unavailable', reason: 'library', order })
    expect(
      await compileKeptLook(order, {
        looks: access(libraryFake({ readLook: async () => null })),
        compile,
      }),
    ).toEqual({ kind: 'unavailable', reason: 'missing', order })
    expect(compile).not.toHaveBeenCalled()

    const full = libraryFake({
      storeReport: async () => {
        throw new DOMException('full', 'QuotaExceededError')
      },
    })
    const outcome = await compileKeptLook(order, {
      looks: access(full),
      compile: async () => ({ kind: 'compiled', report, artifact }),
    })
    expect(outcome.kind).toBe('compiled')
  })

  it('delivers a taken artifact and records it under its report and look', async () => {
    const library = libraryFake()
    const deliver = vi.fn()
    const outcome: CompiledOutcome = {
      kind: 'compiled',
      report,
      artifact,
      order,
    }
    await takeCompiledArtifact(outcome, { looks: access(library) }, deliver)
    expect(deliver).toHaveBeenCalledWith(artifact)
    expect(library.recordCompilation).toHaveBeenCalledWith({
      artifact_sha256: artifact.sha256,
      report_sha256: 'r'.repeat(64),
      look_sha256: order.lookSha256,
      target_id: 'adobe-rgbtable-xmp',
      filename: 'Warm-Fade.xmp',
    })

    // Without the library the file is still the user's.
    const again = vi.fn()
    await takeCompiledArtifact(outcome, { looks: access(null) }, again)
    expect(again).toHaveBeenCalledOnce()
  })

  it('offers a LUMIX file under the card name the library claims for it', async () => {
    const lumix = { ...order, targetId: 'panasonic-lumix-cube' as const }
    const compile = async (): Promise<LookCompileAnswer> => ({
      kind: 'compiled',
      report,
      artifact: cardFile,
    })
    const named = async (library: ReturnType<typeof libraryFake>) => {
      const outcome = await compileKeptLook(lumix, {
        looks: access(library),
        compile,
      })
      if (outcome.kind !== 'compiled') throw new Error(outcome.kind)
      return outcome.artifact.filename
    }

    const free = libraryFake()
    expect(await named(free)).toBe('WARMFADE.CUBE')
    expect(free.claimCardName).toHaveBeenCalledWith(
      'WARMFADE.CUBE',
      cardFile.sha256,
    )
    // Another artifact of the same title holds the stem.
    const held = libraryFake({
      claimCardName: vi.fn(async (filename) => filename !== 'WARMFADE.CUBE'),
    })
    expect(await named(held)).toBe('WARMBBBB.CUBE')
    // A claim the store cannot write leaves the rule's own name.
    const full = libraryFake({
      claimCardName: async () => {
        throw new DOMException('full', 'QuotaExceededError')
      },
    })
    expect(await named(full)).toBe(cardFile.filename)
    // A compile cancelled while its report is stored claims no name.
    const cancelled = new AbortController()
    const late = libraryFake({
      storeReport: async () => cancelled.abort(),
    })
    await expect(
      compileKeptLook(
        lumix,
        { looks: access(late), compile },
        cancelled.signal,
      ),
    ).rejects.toThrow()
    expect(late.claimCardName).not.toHaveBeenCalled()
    // A Camera Raw profile claims nothing.
    const profile = libraryFake()
    await compileKeptLook(order, {
      looks: access(profile),
      compile: async () => ({ kind: 'compiled', report, artifact }),
    })
    expect(profile.claimCardName).not.toHaveBeenCalled()
  })

  it('writes to the picked card under the name it claims, records it as taken, and says why not', async () => {
    const outcome: CompiledOutcome = {
      kind: 'compiled',
      report,
      artifact: cardFile,
      order: { ...order, targetId: 'panasonic-lumix-cube' },
    }
    const root = {} as FileSystemDirectoryHandle
    const pick = async () => root
    const library = libraryFake()
    vi.mocked(writeCardFile).mockImplementation(
      async (_root, _title, file, claim) => {
        await claim('WARMBBBB.CUBE', file.sha256)
        return { filename: 'WARMBBBB.CUBE', written: true, dcim: true }
      },
    )
    expect(
      await writeCompiledToCard(outcome, { looks: access(library) }, pick),
    ).toEqual({
      kind: 'written',
      filename: 'WARMBBBB.CUBE',
      written: true,
      dcim: true,
    })
    expect(writeCardFile).toHaveBeenCalledWith(
      root,
      'Warm Fade',
      cardFile,
      expect.any(Function),
    )
    expect(library.claimCardName).toHaveBeenCalledWith(
      'WARMBBBB.CUBE',
      cardFile.sha256,
    )
    expect(library.recordCompilation).toHaveBeenCalledWith(
      expect.objectContaining({ filename: 'WARMBBBB.CUBE' }),
    )

    const refusing = (name: string) => async () => {
      throw new DOMException(name, name)
    }
    const looks = access(library)
    expect(
      await writeCompiledToCard(outcome, { looks }, refusing('AbortError')),
    ).toEqual({ kind: 'cancelled' })
    expect(
      await writeCompiledToCard(
        outcome,
        { looks },
        refusing('NotAllowedError'),
      ),
    ).toEqual({ kind: 'refused', reason: 'folder' })
    expect(
      await writeCompiledToCard(outcome, { looks: access(null) }, pick),
    ).toEqual({ kind: 'refused', reason: 'library' })
    vi.mocked(writeCardFile).mockRejectedValueOnce(
      new CardReadBackError('WARMBBBB.CUBE'),
    )
    expect(await writeCompiledToCard(outcome, { looks }, pick)).toEqual({
      kind: 'refused',
      reason: 'read-back',
      filename: 'WARMBBBB.CUBE',
    })
  })

  it('tells one order from another by look, strength, target and options', () => {
    expect(sameCompileOrder(order, { ...order, options: { grid: 32 } })).toBe(
      true,
    )
    const changes: Array<Partial<CompileOrder>> = [
      { lookSha256: 'c'.repeat(64) },
      { intensity: 0.71 },
      { targetId: 'panasonic-lumix-cube' },
      { options: { grid: 64 } },
      { options: {} },
    ]
    for (const changed of changes)
      expect(sameCompileOrder(order, { ...order, ...changed })).toBe(false)
  })
})
