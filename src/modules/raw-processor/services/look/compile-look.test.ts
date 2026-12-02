import { describe, expect, it, vi } from 'vitest'

import type { LookAccess } from '~/lib/looks/look-access'
import type { LookCompileAnswer } from '~/lib/looks/look-compile'
import type { LookLibrary } from '~/lib/looks/look-library'

import type { CompiledOutcome, CompileOrder } from './compile-look'
import {
  compileKeptLook,
  sameCompileOrder,
  takeCompiledArtifact,
} from './compile-look'

const order: CompileOrder = {
  lookSha256: 'a'.repeat(64),
  title: 'Warm Fade',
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
const artifact = {
  bytes: new Uint8Array([1]),
  sha256: 'b'.repeat(64),
  mediaType: 'application/rdf+xml',
  filename: 'Warm-Fade.xmp',
}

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
        title: 'Warm Fade',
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

  it('tells one order from another by look, title, strength, target and options', () => {
    expect(sameCompileOrder(order, { ...order, options: { grid: 32 } })).toBe(
      true,
    )
    const changes: Array<Partial<CompileOrder>> = [
      { lookSha256: 'c'.repeat(64) },
      { title: 'Other' },
      { intensity: 0.71 },
      { targetId: 'panasonic-lumix-cube' },
      { options: { grid: 64 } },
      { options: {} },
    ]
    for (const changed of changes)
      expect(sameCompileOrder(order, { ...order, ...changed })).toBe(false)
  })
})
