import {
  parseLookFidelityReport,
  verifyArtifact,
} from '@lumaforge/look-compiler'
import { describe, expect, it } from 'vitest'

import type { LookCompileRequest } from './look-compile'
import { compileStoredLook } from './look-compile'
import { createLookEngine } from './look-engine'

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
