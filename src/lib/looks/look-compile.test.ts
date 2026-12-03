import type { LookFidelityReport } from '@lumaforge/look-compiler'
import {
  parseLookFidelityReport,
  verifyArtifact,
} from '@lumaforge/look-compiler'
import { canonicalizeJson, sha256Hex } from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import type { CompiledArtifact, LookCompileRequest } from './look-compile'
import { compileStoredLook, verifyAgainstStoredLook } from './look-compile'
import { createLookEngine } from './look-engine'
import type { TakenArtifact } from './look-library'

/** An identity `.cube` of 17 points per axis, titled `title`. */
function createTestCube(title: string) {
  const lines = [`TITLE "${title}"`, 'LUT_3D_SIZE 17']
  for (let b = 0; b < 17; b++)
    for (let g = 0; g < 17; g++)
      for (let r = 0; r < 17; r++) lines.push(`${r / 16} ${g / 16} ${b / 16}`)
  return lines.join('\n')
}

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]

/** A kept display look, as the library hands it to a compile. */
async function keptLook(title = 'Warm Fade') {
  const text = [...DISPLAY, createTestCube(title)].join('\n')
  const bytes = new TextEncoder().encode(text)
  const filename = 'warm-fade.cube'
  const result = await createLookEngine().ingest({ bytes, filename })
  if (result.kind !== 'look') throw new Error(result.kind)
  return {
    record: result.record,
    source: { bytes, filename, format: result.format },
  }
}

function request(
  kept: Awaited<ReturnType<typeof keptLook>>,
  patch: Partial<LookCompileRequest> = {},
): LookCompileRequest {
  return {
    ...kept,
    targetId: 'adobe-rgbtable-xmp',
    options: {},
    intensity: 1,
    ...patch,
  }
}

describe('compiling a stored look', () => {
  it('compiles a kept look for Camera Raw under its profile name, with a report the artifact verifies against', async () => {
    const kept = await keptLook()
    const answer = await compileStoredLook(request(kept))
    if (answer.kind !== 'compiled') throw new Error(answer.message)
    expect(answer.artifact.filename).toBe('Warm-Fade.xmp')
    // The report is the compiler's own, readable on any surface.
    expect(parseLookFidelityReport(answer.report)).toEqual({
      ok: true,
      report: answer.report,
    })
    expect(answer.report).toMatchObject({
      look_sha256: kept.record.look_sha256,
      artifact: { sha256: answer.artifact.sha256 },
      target: { id: 'adobe-rgbtable-xmp' },
      reference: { intensity: 1 },
    })
    const engine = createLookEngine()
    const rebuilt = await engine.rebuild(kept.record, kept.source)
    if (rebuilt.kind !== 'look') throw new Error('rebuild')
    const verified = await verifyArtifact(rebuilt.look, answer.artifact.bytes, {
      report: answer.report,
    })
    expect(verified.comparison?.status).toBe('match')
  })

  it('bakes the strength it is given, and names a LUMIX card file after the title', async () => {
    const kept = await keptLook()
    const answer = await compileStoredLook(
      request(kept, { targetId: 'panasonic-lumix-cube', intensity: 0.6 }),
    )
    if (answer.kind !== 'compiled') throw new Error(answer.message)
    expect(answer.report.reference.intensity).toBe(0.6)
    expect(answer.artifact.filename).toBe('WARMFADE.CUBE')
  })

  it('takes the target options it is given', async () => {
    const kept = await keptLook()
    const answer = await compileStoredLook(
      request(kept, { options: { grid: 64 }, intensity: 0.5 }),
    )
    if (answer.kind !== 'compiled') throw new Error(answer.message)
    expect(answer.report.target.options).toMatchObject({ grid: 64 })
  })

  it('refuses a bake that misses the look, with the report that says so', async () => {
    const text = [
      ...DISPLAY,
      createTestCube('Steps').replaceAll(
        /^([\d.]+) ([\d.]+) ([\d.]+)$/gm,
        (_, r: string, g: string, b: string) =>
          [r, g, b]
            .map((v) => (Math.round(Number(v) * 3) / 3).toFixed(6))
            .join(' '),
      ),
    ].join('\n')
    const bytes = new TextEncoder().encode(text)
    const ingested = await createLookEngine().ingest({
      bytes,
      filename: 'steps.cube',
    })
    if (ingested.kind !== 'look') throw new Error(ingested.kind)
    const answer = await compileStoredLook({
      record: ingested.record,
      source: { bytes, filename: 'steps.cube', format: ingested.format },
      targetId: 'panasonic-lumix-cube',
      options: {},
      intensity: 1,
    })
    expect(answer).toMatchObject({
      kind: 'refused',
      reason: 'fidelity',
      report: { verdict: 'refused', artifact: { sha256: expect.any(String) } },
    })
  })

  it('refuses a look the target cannot take, measuring the look alone', async () => {
    const bytes = new TextEncoder().encode(createTestCube('PQ Grade'))
    const ingested = await createLookEngine().ingest({
      bytes,
      filename: 'pq-grade.cube',
      contract: {
        role: 'combined-look-output',
        inputProfile: 'rec2100-pq',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
    if (ingested.kind !== 'look') throw new Error(ingested.kind)
    const answer = await compileStoredLook({
      record: ingested.record,
      source: { bytes, filename: 'pq-grade.cube', format: ingested.format },
      targetId: 'panasonic-lumix-cube',
      options: {},
      intensity: 1,
    })
    expect(answer).toMatchObject({
      kind: 'refused',
      reason: 'unsupported-input',
      report: {
        artifact: null,
        labels: expect.arrayContaining(['unsupported-input']),
      },
    })
  })

  it('refuses a look whose stored source no longer rebuilds it', async () => {
    const kept = await keptLook()
    const tampered = new TextEncoder().encode(
      [...DISPLAY, createTestCube('Other')].join('\n'),
    )
    const answer = await compileStoredLook(
      request({ ...kept, source: { ...kept.source, bytes: tampered } }),
    )
    expect(answer).toMatchObject({
      kind: 'refused',
      reason: 'rebuild',
      report: null,
    })
  })

  it('stops when the compile is cancelled', async () => {
    const kept = await keptLook()
    const controller = new AbortController()
    controller.abort()
    await expect(
      compileStoredLook(request(kept), controller.signal),
    ).rejects.toThrow()
  })
})

/** A compiled artifact as the library records it once taken. */
function taken(
  kept: Awaited<ReturnType<typeof keptLook>>,
  artifact: CompiledArtifact,
  report: LookFidelityReport,
): TakenArtifact {
  return {
    artifact_sha256: artifact.sha256,
    report_sha256: report.report_sha256,
    look_sha256: kept.record.look_sha256,
    target_id: report.target.id,
    filename: artifact.filename,
    accepted_at: 0,
    report,
  }
}

/** A report with other statistics, sealed under its own digest, as one from another engine reads. */
function resealed(
  report: LookFidelityReport,
  patch: (body: Record<string, unknown>) => void,
): LookFidelityReport {
  const { report_sha256: _, ...body } = structuredClone(report) as Record<
    string,
    unknown
  > & { report_sha256: string }
  patch(body)
  return {
    ...body,
    report_sha256: sha256Hex(new TextEncoder().encode(canonicalizeJson(body))),
  } as LookFidelityReport
}

describe('verifying a file against a stored look', () => {
  it('measures a file taken from the look against the report it was taken with', async () => {
    const kept = await keptLook()
    const compiled = await compileStoredLook(request(kept))
    if (compiled.kind !== 'compiled') throw new Error(compiled.message)
    const record = taken(kept, compiled.artifact, compiled.report)
    const answer = await verifyAgainstStoredLook({
      ...kept,
      bytes: compiled.artifact.bytes,
      // Another file taken from the look is no baseline for this one.
      taken: [{ ...record, artifact_sha256: 'f'.repeat(64) }, record],
    })
    expect(answer).toMatchObject({
      kind: 'verified',
      targetId: 'adobe-rgbtable-xmp',
      verifications: [
        {
          recorded: { filename: 'Warm-Fade.xmp', report: compiled.report },
          report: { verdict: compiled.report.verdict },
          comparison: { status: 'match' },
        },
      ],
    })
  })

  it('says which fields a recorded report no longer reproduces', async () => {
    const kept = await keptLook()
    const compiled = await compileStoredLook(
      request(kept, { targetId: 'panasonic-lumix-cube' }),
    )
    if (compiled.kind !== 'compiled') throw new Error(compiled.message)
    const drifted = resealed(compiled.report, (body) => {
      const pipeline = body.pipeline as { overall: { mean: number } }
      pipeline.overall.mean += 0.5
    })
    const answer = await verifyAgainstStoredLook({
      ...kept,
      bytes: compiled.artifact.bytes,
      taken: [taken(kept, compiled.artifact, drifted)],
    })
    if (answer.kind !== 'verified') throw new Error(answer.message)
    expect(answer.verifications[0].comparison).toEqual({
      status: 'mismatch',
      mismatches: ['pipeline.overall.mean'],
      borderline: [],
    })
  })

  it('measures afresh at full strength a file never taken from the look', async () => {
    const kept = await keptLook()
    const other = await keptLook('Other Look')
    const compiled = await compileStoredLook(
      request(other, { targetId: 'panasonic-lumix-cube', intensity: 0.5 }),
    )
    if (compiled.kind !== 'compiled') throw new Error(compiled.message)
    const record = taken(kept, compiled.artifact, compiled.report)
    const answer = await verifyAgainstStoredLook({
      ...kept,
      bytes: compiled.artifact.bytes,
      // What this look's compilations hold is no baseline for these bytes:
      // another artifact, and these bytes under another target.
      taken: [
        { ...record, artifact_sha256: 'f'.repeat(64) },
        { ...record, target_id: 'adobe-rgbtable-xmp' },
      ],
    })
    expect(answer).toMatchObject({
      kind: 'verified',
      targetId: 'panasonic-lumix-cube',
      verifications: [
        {
          recorded: null,
          comparison: null,
          report: {
            look_sha256: kept.record.look_sha256,
            reference: { intensity: 1 },
          },
        },
      ],
    })
  })

  it('refuses bytes no target recognizes, a cube that is not a LUMIX card file, and a file its target cannot read', async () => {
    const kept = await keptLook()
    await expect(
      verifyAgainstStoredLook({
        ...kept,
        bytes: new TextEncoder().encode('not a look file'),
        taken: [],
      }),
    ).resolves.toMatchObject({
      kind: 'refused',
      reason: 'unrecognized',
      targetId: null,
    })
    // A look's own cube is a cube, not a card file.
    await expect(
      verifyAgainstStoredLook({
        ...kept,
        bytes: new TextEncoder().encode(createTestCube('Plain')),
        taken: [],
      }),
    ).resolves.toMatchObject({
      kind: 'refused',
      reason: 'not-card',
      targetId: 'panasonic-lumix-cube',
    })
    await expect(
      verifyAgainstStoredLook({
        ...kept,
        bytes: new TextEncoder().encode('LUT_3D_SIZE 2\n0 0 0\n'),
        taken: [],
      }),
    ).resolves.toMatchObject({
      kind: 'refused',
      reason: 'unreadable',
      targetId: 'panasonic-lumix-cube',
      message: expect.any(String),
    })
  })

  it("refuses a look the file's target does not take, and a look that no longer rebuilds", async () => {
    const kept = await keptLook()
    const compiled = await compileStoredLook(
      request(kept, { targetId: 'panasonic-lumix-cube' }),
    )
    if (compiled.kind !== 'compiled') throw new Error(compiled.message)
    const bytes = new TextEncoder().encode(createTestCube('PQ Grade'))
    const pq = await createLookEngine().ingest({
      bytes,
      filename: 'pq-grade.cube',
      contract: {
        role: 'combined-look-output',
        inputProfile: 'rec2100-pq',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
    if (pq.kind !== 'look') throw new Error(pq.kind)
    await expect(
      verifyAgainstStoredLook({
        record: pq.record,
        source: { bytes, filename: 'pq-grade.cube', format: pq.format },
        bytes: compiled.artifact.bytes,
        taken: [],
      }),
    ).resolves.toMatchObject({
      kind: 'refused',
      reason: 'unsupported-input',
      targetId: 'panasonic-lumix-cube',
    })
    await expect(
      verifyAgainstStoredLook({
        ...kept,
        source: {
          ...kept.source,
          bytes: new TextEncoder().encode(
            [...DISPLAY, createTestCube('Other')].join('\n'),
          ),
        },
        bytes: compiled.artifact.bytes,
        taken: [],
      }),
    ).resolves.toMatchObject({ kind: 'refused', reason: 'rebuild' })
  })
})
