// @vitest-environment node
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { assertGainMapJpeg } from '@lumaforge/render-engine/export'
import { sealRenderManifest } from '@lumaforge/render-engine/manifest'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

import { resolveConcurrency } from '../services/candidate-pool'
import { createTempDir } from '../test-support/files'
import {
  createCliHarness,
  describeWithFixture,
  FIXTURE_PATH,
  identityCube,
} from './fixture'

let cwd: string
let cli: ReturnType<typeof createCliHarness>

/** The RAW workers an export reads on: `auto` on the default desktop profile. */
const EXPORT_WORKERS = resolveConcurrency({
  requested: 'auto',
  memoryProfile: 'desktop',
})
let sessionId = ''
let server: Server
let serverBase = ''
const DISPLAY_CUBE = identityCube([
  'LUMAFORGE_ROLE=display-look',
  'LUMAFORGE_INPUT_PROFILE=display-srgb',
])
const DISPLAY_CUBE_SHA = createHash('sha256').update(DISPLAY_CUBE).digest('hex')
const LOCKED_FIXTURE_SHA256 =
  '7a2a9747a0cb1537007233ce7e8b7233c5ee641d683b7b3da29e22387994a0d7'
// The APP1 EXIF segment that services/export.test.ts pins byte for byte.
const EXPORT_APP1_SHA256 =
  'fcb3ea3f36b0f1d4da8bd83d974da9013b3546d7a222a3a0231d69aeb6e24c9e'

async function exportApp1Sha256(path: string): Promise<string> {
  const jpeg = await readFile(path)
  // SOI, the encoder's 18-byte JFIF APP0, then the 391-byte EXIF APP1.
  expect(jpeg.subarray(0, 4).toString('hex')).toBe('ffd8ffe0')
  expect(jpeg.subarray(20, 24).toString('hex')).toBe('ffe10185')
  return createHash('sha256')
    .update(jpeg.subarray(20, 20 + 391))
    .digest('hex')
}

/** The primary image of a gain-map JPEG with its APP2 segments removed. */
function primaryWithoutApp2(jpeg: Buffer): Buffer {
  const parts: Buffer[] = [jpeg.subarray(0, 2)]
  let offset = 2
  let primaryEnd = jpeg.length
  while (jpeg[offset] === 0xFF && jpeg[offset + 1] >= 0xE0) {
    const end = offset + 2 + jpeg.readUInt16BE(offset + 2)
    const segment = jpeg.subarray(offset, end)
    if (segment.subarray(4, 8).toString('latin1') === 'MPF\0') {
      primaryEnd = segment.readUInt32BE(4 + 4 + 50 + 4)
    }
    if (jpeg[offset + 1] !== 0xE2) parts.push(segment)
    offset = end
  }
  parts.push(jpeg.subarray(offset, primaryEnd))
  return Buffer.concat(parts)
}

beforeAll(async () => {
  // LibRaw resolves the capture time with local-time mktime, so the EXIF
  // dates follow the host timezone; the goldens are recorded under UTC.
  vi.stubEnv('TZ', 'UTC')
  expect(new Date(0).getTimezoneOffset()).toBe(0)
  cwd = await createTempDir('lmfg-e2e-')
  cli = createCliHarness(cwd)
  await writeFile(join(cwd, 'display.cube'), DISPLAY_CUBE)
  await writeFile(
    join(cwd, 'mystery.cube'),
    identityCube(['Sony S-Gamut3.Cine S-Log3 to Rec709']),
  )
  await writeFile(
    join(cwd, 'params.json'),
    JSON.stringify({
      contrast: 20,
      look: {
        path: 'display.cube',
        contract: { role: 'display-look', input_profile: 'display-srgb' },
      },
    }),
  )
  await writeFile(
    join(cwd, 'sweep.json'),
    JSON.stringify({
      base: {
        look: {
          path: 'display.cube',
          contract: { role: 'display-look', input_profile: 'display-srgb' },
        },
      },
      axes: { exposure_ev: [-0.5, 0.5], temperature: [-20, 20] },
    }),
  )
  server = createServer((request, response) => {
    if (
      request.url === '/display.cube' ||
      request.url === '/download.php?asset=look.cube'
    ) {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end(DISPLAY_CUBE)
      return
    }
    response.writeHead(404)
    response.end()
  })
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  )
  const address = server.address()
  serverBase =
    typeof address === 'object' && address
      ? `http://127.0.0.1:${address.port}`
      : ''
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await rm(cwd, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

describeWithFixture('lmfg agent loop', () => {
  it('session init → inspect → status', async () => {
    const init = await cli.run('session', 'init', '--source', FIXTURE_PATH)
    expect(init.code, init.stdout).toBe(0)
    sessionId = init.envelope.result!.id as string
    expect(sessionId).toMatch(/^sess_/)

    const inspect = await cli.run('inspect', '--session', sessionId)
    expect(inspect.code, inspect.stdout).toBe(0)
    expect(
      (inspect.envelope.result!.metadata as { make: string }).make,
    ).toMatch(/apple/i)
    expect(
      existsSync(
        join(
          cwd,
          '.lmfg',
          'sessions',
          sessionId,
          'source',
          'embedded-preview.jpg',
        ),
      ),
    ).toBe(true)

    const status = await cli.run('session', 'status', '--session', sessionId)
    expect(status.code).toBe(0)
    expect(status.envelope.result).toMatchObject({
      status: 'inspected',
      decoded_dimensions: { width: 4032, height: 3024 },
    })
    const list = await cli.run('session', 'list')
    expect((list.envelope.result!.sessions as unknown[]).length).toBe(1)
  }, 60_000)

  it('inspects candidates, ingests a confirmed contract, and shows its renditions', async () => {
    const inspected = await cli.run('look', 'inspect', 'display.cube')
    expect(inspected.envelope.result).toMatchObject({
      look_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      valid: true,
      size: 17,
    })
    const mystery = await cli.run('look', 'inspect', 'mystery.cube')
    expect(mystery.envelope.result).toMatchObject({ look_sha256: null })
    const candidates = mystery.envelope.result!.candidates as unknown[]
    expect(candidates.length).toBeGreaterThan(0)
    await writeFile(join(cwd, 'contract.json'), JSON.stringify(candidates[0]))
    const ingest = await cli.run(
      'look',
      'ingest',
      'mystery.cube',
      '--contract',
      'contract.json',
    )
    expect(ingest.code, ingest.stdout).toBe(0)
    const id = ingest.envelope.result!.look_sha256 as string
    const shown = await cli.run('look', 'show', id)
    expect(shown.envelope.result).toMatchObject({
      look_sha256: id,
      contract_source: 'user',
      renditions: { hdr: 'none' },
    })
    const list = await cli.run('look', 'list')
    expect(list.envelope.result!.looks).toContainEqual(shown.envelope.result)
  })

  it('fetches opaque endpoints by digest and uses a verified cache independently of transport', async () => {
    const workspace = 'endpoint-cache'
    const fetchLook = (url: string, ...flags: string[]) =>
      cli.run(
        'look',
        'fetch',
        '--workspace',
        workspace,
        '--url',
        url,
        '--sha256',
        DISPLAY_CUBE_SHA,
        ...flags,
      )
    const url = `${serverBase}/download.php?asset=look.cube`
    expect((await fetchLook(url)).envelope.error).toMatchObject({
      code: 'network.not_allowed',
    })
    const network = await fetchLook(url, '--allow-network')
    expect(network.envelope.result).toMatchObject({
      cached: false,
      source: {
        filename: `${DISPLAY_CUBE_SHA}.cube`,
        sha256: DISPLAY_CUBE_SHA,
      },
    })
    const offline = await fetchLook('unused location')
    expect(offline.envelope.result).toMatchObject({
      cached: true,
      look_sha256: network.envelope.result!.look_sha256,
      source: { filename: `${DISPLAY_CUBE_SHA}.cube` },
    })
    expect(
      (await fetchLook(`${serverBase}/Named.CUBE`)).envelope.result,
    ).toMatchObject({ cached: true, source: { filename: 'Named.CUBE' } })
    expect(
      (await fetchLook('unused location', '--dry-run')).envelope.result,
    ).toMatchObject({ plan: { cached: true } })
    await writeFile(network.envelope.result!.path as string, 'damaged cache')
    expect((await fetchLook(url, '--dry-run')).envelope.result).toMatchObject({
      plan: { cached: false },
    })
  })

  it('fetches verified bytes, reuses the cache, and renders the stored look by ID', async () => {
    const url = `${serverBase}/display.cube`
    const fetched = await cli.run(
      'look',
      'fetch',
      '--url',
      url,
      '--sha256',
      DISPLAY_CUBE_SHA,
      '--allow-network',
    )
    expect(fetched.code, fetched.stdout).toBe(0)
    const cachedPath = join(cwd, '.lmfg', 'sources', `${DISPLAY_CUBE_SHA}.cube`)
    expect(fetched.envelope.result).toMatchObject({
      path: cachedPath,
      cached: false,
      sha256: DISPLAY_CUBE_SHA,
    })
    expect(fetched.envelope.result!.contract).toMatchObject({
      role: 'display-look',
    })

    const again = await cli.run(
      'look',
      'fetch',
      '--url',
      url,
      '--sha256',
      DISPLAY_CUBE_SHA,
    )
    expect(again.code).toBe(0)
    expect(again.envelope.result).toMatchObject({ cached: true })

    await writeFile(
      join(cwd, 'cached-params.json'),
      JSON.stringify({
        selective_color: { red: { hue: 15 } },
        look: { id: fetched.envelope.result!.look_sha256 },
      }),
    )
    const preview = await cli.run(
      'render',
      'preview',
      '--session',
      sessionId,
      '--params',
      'cached-params.json',
      '--max-pixels',
      '300000',
    )
    expect(preview.code, preview.stdout).toBe(0)
    const manifest = JSON.parse(
      await readFile(
        fileURLToPath(preview.envelope.result!.manifest_uri as string),
        'utf8',
      ),
    )
    expect(manifest.render_params.selective_color.red).toEqual({
      hue: 15,
      saturation: 0,
      lightness: 0,
    })
    expect(manifest.policy.max_pixels).toBe(300000)
    expect(manifest.look.source.sha256).toBe(DISPLAY_CUBE_SHA)
    const manifestPath = fileURLToPath(
      preview.envelope.result!.manifest_uri as string,
    )
    const replay = (...flags: string[]) =>
      cli.run(
        'render',
        'replay',
        '--manifest',
        manifestPath,
        '--source',
        FIXTURE_PATH,
        ...flags,
      )
    // An implicit cache path is only a hint; an explicit override is binding.
    await writeFile(cachedPath, `${DISPLAY_CUBE}\n# stale bytes`)
    const fallback = await replay('--name', 'stale-cache')
    expect(fallback.envelope.result).toMatchObject({
      reproduced: true,
      look_source_reproduced: true,
      skipped_look_sources: [
        {
          location: 'cache',
          path: cachedPath,
          code: 'hash.mismatch',
        },
      ],
    })
    const explicit = await replay(
      '--lut',
      cachedPath,
      '--name',
      'explicit-stale',
    )
    expect(explicit.envelope.error).toMatchObject({
      code: 'hash.mismatch',
      details: { reason: 'same-look-different-source' },
    })
    await writeFile(cachedPath, 'damaged cache')
    const damaged = await replay('--dry-run', '--name', 'damaged-cache')
    expect(damaged.envelope.result).toMatchObject({
      plan: {
        skipped_look_sources: [
          {
            location: 'cache',
            path: cachedPath,
            code: 'look.parse_failed',
          },
        ],
      },
    })
    await rm(cachedPath)
    const fromStore = await replay('--name', 'store-replay')
    expect(fromStore.envelope.result).toMatchObject({
      reproduced: true,
      look_source_reproduced: true,
      skipped_look_sources: [],
    })
    const alternateWorkspace = 'alternate-workspace'
    await writeFile(
      join(cwd, 'alternate.cube'),
      `${DISPLAY_CUBE}\n# same table, different bytes`,
    )
    const alternate = await cli.run(
      'look',
      'ingest',
      'alternate.cube',
      '--workspace',
      alternateWorkspace,
    )
    expect(alternate.envelope.result!.look_sha256).toBe(
      manifest.look.look_sha256,
    )
    const refused = await replay('--workspace', alternateWorkspace)
    expect(refused.envelope.error).toMatchObject({
      code: 'hash.mismatch',
      details: {
        reason: 'same-look-different-source',
        expected_sha256: DISPLAY_CUBE_SHA,
      },
    })
    const cached = await cli.run(
      'look',
      'fetch',
      '--url',
      url,
      '--sha256',
      DISPLAY_CUBE_SHA,
      '--allow-network',
      '--workspace',
      alternateWorkspace,
      '--emit',
      'ndjson',
    )
    expect(cached.envelope.result).toMatchObject({
      source_status: 'different-source',
    })
    expect(cached.stdout).toContain('"event":"artifact.ready"')
    const exact = await replay('--workspace', alternateWorkspace)
    expect(exact.envelope.result).toMatchObject({
      reproduced: true,
      look_source_reproduced: true,
    })
  }, 60_000)

  it('refuses to ingest a malformed declared profile', async () => {
    const lut = 'malformed-profile.cube'
    await writeFile(
      join(cwd, lut),
      identityCube([
        'LUMAFORGE_ROLE=display-look',
        'LUMAFORGE_INPUT_PROFILE=unregistered',
        'LUMAFORGE_INPUT_GAMUT=srgb-rec709',
        'LUMAFORGE_INPUT_TRANSFER=srgb',
        'LUMAFORGE_INPUT_RANGE=full',
      ]),
    )
    const preview = await cli.run('look', 'ingest', lut)
    expect(preview.code).toBe(4)
    expect(preview.envelope.error).toMatchObject({
      code: 'look.contract.incomplete',
      message: expect.stringContaining('LUMAFORGE_INPUT_PROFILE'),
    })
  })

  it('render preview writes a verifiable manifest', async () => {
    const preview = await cli.run(
      'render',
      'preview',
      '--session',
      sessionId,
      '--params',
      'params.json',
      '--max-pixels',
      '400000',
    )
    expect(preview.code, preview.stdout).toBe(0)
    const result = preview.envelope.result!
    expect(result.decode).toBe('quick')
    const verify = await cli.run(
      'manifest',
      'verify',
      fileURLToPath(result.manifest_uri as string),
    )
    expect(verify.code, verify.stdout).toBe(0)
    expect(verify.envelope.result).toMatchObject({
      valid: true,
      kind: 'preview',
      environment_match: true,
    })
  }, 60_000)

  it('render sweep streams NDJSON and produces a contact sheet; compare and metrics work', async () => {
    const sweep = await cli.run(
      'render',
      'sweep',
      '--session',
      sessionId,
      '--plan',
      'sweep.json',
      '--contact-sheet',
      '--max-pixels',
      '300000',
      '--emit',
      'ndjson',
    )
    expect(sweep.code, sweep.stdout).toBe(0)
    expect(sweep.lines[0]).toMatchObject({
      event: 'started',
      schema: 'lmfg.event.v1',
    })
    expect(
      sweep.lines.filter((l) => l.event === 'candidate.ready'),
    ).toHaveLength(4)
    expect(sweep.envelope).toMatchObject({
      event: 'completed',
      ok: true,
      result_schema: 'lmfg.render.sweep.v1',
    })
    const result = sweep.envelope.result!
    expect(result.iteration_id).toBe('iter_0001')
    expect(result.contact_sheet).not.toBeNull()

    const sheet = await cli.run(
      'compare',
      'sheet',
      '--session',
      sessionId,
      '--iteration',
      'iter_0001',
      '--layout',
      '4x1',
    )
    expect(sheet.code, sheet.stdout).toBe(0)
    expect(sheet.envelope.result).toMatchObject({
      contact_sheet: { cols: 4, rows: 1 },
    })

    const metrics = await cli.run(
      'metrics',
      'compute',
      '--session',
      sessionId,
      '--iteration',
      'iter_0001',
      '--candidate',
      'cand_0001',
    )
    expect(metrics.code).toBe(0)
    expect(
      (metrics.envelope.result!.metrics as { schema: string }).schema,
    ).toBe('lmfg.metrics.v1')
  }, 120_000)

  it('render sweep with worker threads is byte-identical to the serial run', async () => {
    await writeFile(
      join(cwd, 'parallel-sweep.json'),
      JSON.stringify({
        base: {
          look: {
            path: 'display.cube',
            contract: { role: 'display-look', input_profile: 'display-srgb' },
          },
        },
        axes: { exposure_ev: [-0.4, 0, 0.4], contrast: [-15, 20] },
      }),
    )
    const serial = await cli.run(
      'render',
      'sweep',
      '--session',
      sessionId,
      '--plan',
      'parallel-sweep.json',
      '--concurrency',
      '1',
    )
    expect(serial.code, serial.stdout).toBe(0)
    const parallel = await cli.run(
      'render',
      'sweep',
      '--session',
      sessionId,
      '--plan',
      'parallel-sweep.json',
      '--concurrency',
      '3',
    )
    expect(parallel.code, parallel.stdout).toBe(0)
    const serialResult = serial.envelope.result as {
      concurrency: number
      candidates: Array<{
        index: number
        sha256: string
        manifest_sha256: string
        manifest_uri: string
      }>
    }
    const parallelResult = parallel.envelope.result as typeof serialResult
    expect(serialResult.concurrency).toBe(1)
    expect(parallelResult.concurrency).toBe(3)
    expect(parallelResult.candidates).toHaveLength(6)
    const byIndex = (list: typeof serialResult.candidates) =>
      [...list].sort((a, b) => a.index - b.index).map((c) => c.sha256)
    expect(byIndex(parallelResult.candidates)).toEqual(
      byIndex(serialResult.candidates),
    )
    const fingerprintsOf = async (list: typeof serialResult.candidates) =>
      Promise.all(
        [...list]
          .sort((a, b) => a.index - b.index)
          .map(async (candidate) => {
            const manifest = JSON.parse(
              await readFile(fileURLToPath(candidate.manifest_uri), 'utf8'),
            ) as {
              color_graph: { fingerprint: string }
              policy: { concurrency: number }
            }
            return manifest.color_graph.fingerprint
          }),
      )
    expect(await fingerprintsOf(parallelResult.candidates)).toEqual(
      await fingerprintsOf(serialResult.candidates),
    )
    const parallelManifest = JSON.parse(
      await readFile(
        fileURLToPath(parallelResult.candidates[0].manifest_uri),
        'utf8',
      ),
    ) as { policy: { concurrency: number } }
    expect(parallelManifest.policy.concurrency).toBe(3)

    const rejected = await cli.run(
      'render',
      'sweep',
      '--session',
      sessionId,
      '--plan',
      'parallel-sweep.json',
      '--concurrency',
      '0',
    )
    expect(rejected.code).toBe(2)
  }, 240_000)

  it('metrics compare and rank evaluate the sweep, and inline JSON options replace files', async () => {
    const sweep = await cli.run(
      'render',
      'sweep',
      '--session',
      sessionId,
      '--plan-json',
      JSON.stringify({
        base: {
          look: {
            path: 'display.cube',
            contract: { role: 'display-look', input_profile: 'display-srgb' },
          },
        },
        axes: { exposure_ev: [-0.5, 0, 0.5] },
      }),
      '--concurrency',
      '2',
    )
    expect(sweep.code, sweep.stdout).toBe(0)
    const iterationId = (sweep.envelope.result as { iteration_id: string })
      .iteration_id
    const compared = await cli.run(
      'metrics',
      'compare',
      '--session',
      sessionId,
      '--iteration',
      iterationId,
      '--baseline',
      'cand_0002',
    )
    expect(compared.code, compared.stdout).toBe(0)
    const comparison = compared.envelope.result as {
      baseline_candidate_id: string
      candidates: Array<{
        candidate_id: string
        deltas: Record<
          string,
          { baseline: number; value: number; delta: number }
        >
      }>
    }
    expect(comparison.baseline_candidate_id).toBe('cand_0002')
    expect(comparison.candidates).toHaveLength(3)
    const baselineRow = comparison.candidates.find(
      (c) => c.candidate_id === 'cand_0002',
    )!
    expect(baselineRow.deltas['luma.mean'].delta).toBe(0)
    const darker = comparison.candidates.find(
      (c) => c.candidate_id === 'cand_0001',
    )!
    const brighter = comparison.candidates.find(
      (c) => c.candidate_id === 'cand_0003',
    )!
    expect(darker.deltas['luma.mean'].delta).toBeLessThan(0)
    expect(brighter.deltas['luma.mean'].delta).toBeGreaterThan(0)

    const ranked = await cli.run(
      'metrics',
      'rank',
      '--session',
      sessionId,
      '--iteration',
      iterationId,
      '--objective',
      JSON.stringify({
        'luma.mean': { target: baselineRow.deltas['luma.mean'].value },
      }),
    )
    expect(ranked.code, ranked.stdout).toBe(0)
    const ranking = (
      ranked.envelope.result as {
        ranking: Array<{ rank: number; candidate_id: string; score: number }>
      }
    ).ranking
    expect(ranking.map((entry) => entry.rank)).toEqual([1, 2, 3])
    expect(ranking[0]).toMatchObject({ candidate_id: 'cand_0002', score: 0 })
    expect(ranking[1].score).toBeGreaterThan(0)
    expect(ranking[2].score).toBeGreaterThanOrEqual(ranking[1].score)

    const badObjective = await cli.run(
      'metrics',
      'rank',
      '--session',
      sessionId,
      '--iteration',
      iterationId,
      '--objective',
      JSON.stringify({ 'luma.nope': { target: 1 } }),
    )
    expect(badObjective.code).toBe(2)

    const inlinePreview = await cli.run(
      'render',
      'preview',
      '--session',
      sessionId,
      '--params-json',
      JSON.stringify({
        exposure_ev: 0.1,
        look: {
          path: 'display.cube',
          contract: { role: 'display-look', input_profile: 'display-srgb' },
        },
      }),
    )
    expect(inlinePreview.code, inlinePreview.stdout).toBe(0)
    const both = await cli.run(
      'render',
      'preview',
      '--session',
      sessionId,
      '--params',
      'params.json',
      '--params-json',
      '{}',
    )
    expect(both.code).toBe(2)

    const validated = await cli.run(
      'look',
      'ingest',
      'display.cube',
      '--contract-json',
      JSON.stringify({
        role: 'display-look',
        input_gamut: 'srgb-rec709',
        input_transfer: 'srgb',
        input_range: 'full',
      }),
    )
    expect(validated.code, validated.stdout).toBe(0)
  }, 240_000)

  it('render export chains the candidate manifest and refuses unsafe rewrites', async () => {
    const candidateManifest = JSON.parse(
      await readFile(
        join(
          cwd,
          '.lmfg',
          'sessions',
          sessionId,
          'iterations',
          'iter_0001',
          'candidates',
          'cand_0002',
          'manifest.json',
        ),
        'utf8',
      ),
    )
    const exported = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--iteration',
      'iter_0001',
      '--candidate',
      'cand_0002',
    )
    expect(exported.code, exported.stdout).toBe(0)
    const result = exported.envelope.result!
    expect(result.parent_manifest_sha256).toBe(
      candidateManifest.manifest_sha256,
    )
    expect((result.output as { width: number }).width).toBe(4032)
    const verify = await cli.run(
      'manifest',
      'verify',
      fileURLToPath(result.manifest_uri as string),
    )
    expect(verify.code).toBe(0)
    const show = await cli.run(
      'manifest',
      'show',
      fileURLToPath(result.manifest_uri as string),
    )
    expect((show.envelope.result!.manifest as { kind: string }).kind).toBe(
      'export',
    )
    expect(result.strips).toBe(6)
    expect(result.output).toMatchObject({
      width: 4032,
      height: 3024,
      quality: 92,
    })
    const exportManifest = JSON.parse(
      await readFile(fileURLToPath(result.manifest_uri as string), 'utf8'),
    )
    expect(exportManifest.source_raw).toMatchObject({
      sha256: LOCKED_FIXTURE_SHA256,
      byte_size: 11_115_746,
    })
    expect(exportManifest.policy).toStrictEqual({
      kind: 'export-full',
      row_slice: 512,
      concurrency: EXPORT_WORKERS,
    })
    expect(exportManifest.output).toMatchObject({
      format: 'jpeg',
      dimensions: { width: 4032, height: 3024 },
      color_space: 'srgb',
      quality: 92,
      filename: 'final.jpg',
    })
    expect(
      await exportApp1Sha256((result.output as { path: string }).path),
    ).toBe(EXPORT_APP1_SHA256)

    const rows = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--params-json',
      JSON.stringify({ exposure_ev: 0.3 }),
      '--quality',
      '90',
      '--preferred-rows',
      '5000',
      '--output',
      'rows',
    )
    expect(rows.code, rows.stdout).toBe(0)
    const rowsResult = rows.envelope.result!
    // The requested strip height is recorded verbatim even though the engine
    // clamps it and covers the frame in a single strip.
    expect(rowsResult.strips).toBe(1)
    const rowsManifest = JSON.parse(
      await readFile(fileURLToPath(rowsResult.manifest_uri as string), 'utf8'),
    )
    expect(rowsManifest.policy).toStrictEqual({
      kind: 'export-full',
      row_slice: 5000,
      concurrency: EXPORT_WORKERS,
    })
    expect(rowsManifest.output).toMatchObject({
      quality: 90,
      filename: 'rows.jpg',
    })
    expect(
      await exportApp1Sha256((rowsResult.output as { path: string }).path),
    ).toBe(EXPORT_APP1_SHA256)

    const again = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--params',
      'params.json',
    )
    expect(again.code).toBe(2)
    expect(again.envelope.error).toMatchObject({ code: 'args.invalid' })
  }, 120_000)

  it('render replay publishes nothing when a valid manifest records different output bytes', async () => {
    const exportManifest = join(
      cwd,
      '.lmfg',
      'sessions',
      sessionId,
      'exports',
      'final.manifest.json',
    )
    const original = JSON.parse(await readFile(exportManifest, 'utf8'))
    const foreign = sealRenderManifest({
      ...original,
      output: { ...original.output, sha256: 'f'.repeat(64) },
    })
    const foreignPath = join(cwd, 'foreign.manifest.json')
    await writeFile(foreignPath, JSON.stringify(foreign))
    const verify = await cli.run('manifest', 'verify', foreignPath)
    expect(verify.code, verify.stdout).toBe(0)

    const replayed = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      foreignPath,
      '--name',
      'foreign',
    )
    expect(replayed.code).toBe(8)
    expect(replayed.envelope.error).toMatchObject({
      code: 'replay.mismatch',
      details: {
        stage: 'output',
        published: false,
        expected_sha256: 'f'.repeat(64),
        actual_sha256: original.output.sha256,
      },
    })
    const foreignReplay = join(
      cwd,
      '.lmfg',
      'sessions',
      sessionId,
      'replays',
      'foreign',
    )
    expect(existsSync(join(foreignReplay, 'output.jpg'))).toBe(false)
    expect(existsSync(join(foreignReplay, 'manifest.json'))).toBe(false)

    const traversal = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      exportManifest,
      '--name',
      '../escape',
    )
    expect(traversal.code).toBe(2)
    expect(traversal.envelope.error).toMatchObject({ code: 'args.invalid' })
  }, 240_000)

  it('render replay reproduces export and candidate manifests byte for byte', async () => {
    const exportManifest = join(
      cwd,
      '.lmfg',
      'sessions',
      sessionId,
      'exports',
      'final.manifest.json',
    )
    const replayed = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      exportManifest,
    )
    expect(replayed.code, replayed.stdout).toBe(0)
    expect(replayed.envelope.result).toMatchObject({
      kind: 'export',
      reproduced: true,
      fingerprint_match: true,
    })
    const original = JSON.parse(await readFile(exportManifest, 'utf8'))
    expect(replayed.envelope.result!.actual_sha256).toBe(original.output.sha256)
    expect(replayed.envelope.result!.parent_manifest_sha256).toBe(
      original.manifest_sha256,
    )
    const verify = await cli.run(
      'manifest',
      'verify',
      fileURLToPath(replayed.envelope.result!.manifest_uri as string),
    )
    expect(verify.code).toBe(0)

    const candidateManifest = join(
      cwd,
      '.lmfg',
      'sessions',
      sessionId,
      'iterations',
      'iter_0001',
      'candidates',
      'cand_0003',
      'manifest.json',
    )
    const candidate = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      candidateManifest,
      '--name',
      'cand3',
    )
    expect(candidate.code, candidate.stdout).toBe(0)
    expect(candidate.envelope.result).toMatchObject({
      kind: 'candidate',
      reproduced: true,
    })
    expect(
      existsSync(
        join(
          cwd,
          '.lmfg',
          'sessions',
          sessionId,
          'replays',
          'cand3',
          'output.jpg',
        ),
      ),
    ).toBe(true)

    const alteredSource = join(cwd, 'altered.dng')
    await copyFile(FIXTURE_PATH, alteredSource)
    const bytes = await readFile(alteredSource)
    await writeFile(alteredSource, Buffer.concat([bytes, Buffer.from([0])]))
    const mismatch = await cli.run(
      'render',
      'replay',
      '--manifest',
      exportManifest,
      '--source',
      alteredSource,
    )
    expect(mismatch.code).toBe(6)
    expect(mismatch.envelope.error).toMatchObject({ code: 'hash.mismatch' })
  }, 180_000)

  it('render export --hdr adds a gain map to the unchanged SDR export and replays it', async () => {
    const params = JSON.stringify({ exposure_ev: 1, contrast: 10 })
    const exportAs = (name: string, ...extra: string[]) =>
      cli.run(
        'render',
        'export',
        '--session',
        sessionId,
        '--params-json',
        params,
        '--output',
        name,
        ...extra,
      )
    const sdr = await exportAs('look-sdr')
    expect(sdr.code, sdr.stdout).toBe(0)
    expect(sdr.envelope.result!.hdr_gain_map).toBe(false)
    const hdr = await exportAs('look-hdr', '--hdr')
    expect(hdr.code, hdr.stdout).toBe(0)
    expect(hdr.envelope.result!.hdr_gain_map).toBe(true)

    const output = (result: Record<string, unknown>) =>
      readFile((result.output as { path: string }).path)
    const sdrBytes = await output(sdr.envelope.result!)
    const hdrBytes = await output(hdr.envelope.result!)
    expect(() => assertGainMapJpeg(new Uint8Array(hdrBytes))).not.toThrow()
    // Without its APP2 segments and the gain map after it, the primary is
    // the SDR export byte for byte.
    expect(Buffer.compare(primaryWithoutApp2(hdrBytes), sdrBytes)).toBe(0)

    const manifestPath = fileURLToPath(
      hdr.envelope.result!.manifest_uri as string,
    )
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(manifest.output.hdr_gain_map).toEqual({
      format: 'iso-21496-1',
      gamut: 'rec2020',
      reference_white_nits: 203,
      nominal_peak_nits: 1000,
      quality: 98,
    })
    const replayed = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      manifestPath,
      '--name',
      'look-hdr',
    )
    expect(replayed.code, replayed.stdout).toBe(0)
    expect(replayed.envelope.result).toMatchObject({
      kind: 'export',
      reproduced: true,
      hdr_gain_map: true,
      actual_sha256: manifest.output.sha256,
    })

    const withLut = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--params',
      'params.json',
      '--output',
      'lut-hdr',
      '--hdr',
    )
    expect(withLut.code).toBe(8)
    expect(withLut.envelope.error).toMatchObject({
      code: 'export.refused',
      details: { stage: 'hdr', reason: 'lut-display-output' },
    })

    // A scene-creative LUT that outputs camera log keeps the scene, so it
    // has the HDR rendition the gain map stores.
    await writeFile(join(cwd, 'scene.cube'), identityCube([]))
    const sceneParams = JSON.stringify({
      exposure_ev: 1,
      intensity: 0.8,
      look: {
        path: 'scene.cube',
        contract: {
          role: 'scene-creative',
          input_profile: 'sony-sgamut3cine-slog3',
          output_gamut: 's-gamut3-cine',
          output_transfer: 's-log3',
          output_range: 'full',
        },
      },
    })
    const exportScene = (name: string, ...extra: string[]) =>
      cli.run(
        'render',
        'export',
        '--session',
        sessionId,
        '--params-json',
        sceneParams,
        '--output',
        name,
        ...extra,
      )
    const sceneSdr = await exportScene('scene-sdr')
    expect(sceneSdr.code, sceneSdr.stdout).toBe(0)
    const sceneHdr = await exportScene('scene-hdr', '--hdr')
    expect(sceneHdr.code, sceneHdr.stdout).toBe(0)
    expect(sceneHdr.envelope.result!.hdr_gain_map).toBe(true)
    const sceneHdrBytes = await output(sceneHdr.envelope.result!)
    expect(() => assertGainMapJpeg(new Uint8Array(sceneHdrBytes))).not.toThrow()
    expect(
      Buffer.compare(
        primaryWithoutApp2(sceneHdrBytes),
        await output(sceneSdr.envelope.result!),
      ),
    ).toBe(0)
    const sceneReplay = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      fileURLToPath(sceneHdr.envelope.result!.manifest_uri as string),
      '--lut',
      'scene.cube',
      '--name',
      'scene-hdr',
    )
    expect(sceneReplay.code, sceneReplay.stdout).toBe(0)
    expect(sceneReplay.envelope.result).toMatchObject({
      reproduced: true,
      hdr_gain_map: true,
    })

    // A LUT that outputs PQ: its display light is the HDR rendition, and
    // the SDR export rolls that light off onto SDR white.
    const pqParams = JSON.stringify({
      exposure_ev: 1,
      intensity: 0.8,
      look: {
        path: 'scene.cube',
        contract: {
          role: 'combined-look-output',
          input_profile: 'rec2100-pq',
          output_gamut: 'rec2020',
          output_transfer: 'pq',
          output_range: 'full',
        },
      },
    })
    const exportPq = (name: string, ...extra: string[]) =>
      cli.run(
        'render',
        'export',
        '--session',
        sessionId,
        '--params-json',
        pqParams,
        '--output',
        name,
        ...extra,
      )
    const pqSdr = await exportPq('pq-sdr')
    expect(pqSdr.code, pqSdr.stdout).toBe(0)
    const pqHdr = await exportPq('pq-hdr', '--hdr')
    expect(pqHdr.code, pqHdr.stdout).toBe(0)
    expect(pqHdr.envelope.result!.hdr_gain_map).toBe(true)
    const pqHdrBytes = await output(pqHdr.envelope.result!)
    expect(() => assertGainMapJpeg(new Uint8Array(pqHdrBytes))).not.toThrow()
    expect(
      Buffer.compare(
        primaryWithoutApp2(pqHdrBytes),
        await output(pqSdr.envelope.result!),
      ),
    ).toBe(0)
    const pqReplay = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      fileURLToPath(pqHdr.envelope.result!.manifest_uri as string),
      '--lut',
      'scene.cube',
      '--name',
      'pq-hdr',
    )
    expect(pqReplay.code, pqReplay.stdout).toBe(0)
    expect(pqReplay.envelope.result).toMatchObject({
      reproduced: true,
      hdr_gain_map: true,
    })
  }, 540_000)

  it('fails closed with spec exit codes', async () => {
    const browser = await cli.run(
      'render',
      'preview',
      '--session',
      sessionId,
      '--tier',
      'browser',
    )
    expect(browser.code).toBe(3)
    expect(browser.envelope.error).toMatchObject({ code: 'tier.unavailable' })

    const incomplete = await cli.run('look', 'ingest', 'mystery.cube')
    expect(incomplete.code).toBe(4)
    expect(incomplete.envelope.error).toMatchObject({
      code: 'look.contract.incomplete',
    })
    expect(
      (incomplete.envelope.error!.suggested_next_actions as string[])[0],
    ).toMatch(/look inspect/)

    const missing = await cli.run('session', 'init', '--source', 'nope.dng')
    expect(missing.code).toBe(2)

    const dry = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--params',
      'params.json',
      '--output',
      'dry',
      '--dry-run',
    )
    expect(dry.code).toBe(0)
    expect(dry.envelope).toMatchObject({
      schema: 'lmfg.dry-run.v1',
      result: { dry_run: true, command: 'render.export' },
    })
    expect(
      existsSync(
        join(cwd, '.lmfg', 'sessions', sessionId, 'exports', 'dry.jpg'),
      ),
    ).toBe(false)

    const timeout = await cli.run(
      'render',
      'export',
      '--session',
      sessionId,
      '--params',
      'params.json',
      '--output',
      'slow',
      '--timeout',
      '1',
    )
    expect(timeout.code).toBe(9)
    expect(timeout.envelope.error).toMatchObject({ code: 'timeout' })

    const tampered = join(
      cwd,
      '.lmfg',
      'sessions',
      sessionId,
      'exports',
      'final.manifest.json',
    )
    const manifest = JSON.parse(await readFile(tampered, 'utf8'))
    manifest.render_params.exposure_ev = 3
    await writeFile(tampered, JSON.stringify(manifest))
    const broken = await cli.run('manifest', 'verify', tampered)
    expect(broken.code).toBe(1)
    expect(broken.envelope.error).toMatchObject({ code: 'manifest.invalid' })
    const replayBroken = await cli.run(
      'render',
      'replay',
      '--session',
      sessionId,
      '--manifest',
      tampered,
    )
    expect(replayBroken.code).toBe(1)
  }, 180_000)

  it('ingests the CC0 Camera Raw profile and exports the public DNG with its stored look', async () => {
    const profile = fileURLToPath(
      new URL(
        '../../../look-compiler/src/testing/neon-pink-and-blue.xmp',
        import.meta.url,
      ),
    )
    const added = await cli.run('look', 'ingest', profile)
    expect(added.code, added.stdout).toBe(0)
    const signal = { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' }
    const contract = { role: 'display-look', input: signal, output: signal }
    const source = {
      kind: 'file',
      filename: 'neon-pink-and-blue.xmp',
      format: 'adobe-xmp',
    }
    expect(added.envelope.result).toMatchObject({
      title: 'Neon Pink and Blue',
      authored_for: 'adobe-camera-raw',
      base_rendering: 'linear-clip-srgb',
      contract_source: 'format-rule',
      contract,
      source,
    })
    const id = added.envelope.result!.look_sha256 as string
    const init = await cli.run('session', 'init', '--source', FIXTURE_PATH)
    expect(init.code, init.stdout).toBe(0)
    const exported = await cli.run(
      'render',
      'export',
      '--session',
      init.envelope.result!.id as string,
      '--params-json',
      JSON.stringify({ look: { id } }),
      '--output',
      'neon',
    )
    expect(exported.code, exported.stdout).toBe(0)
    const manifest = JSON.parse(
      await readFile(
        fileURLToPath(exported.envelope.result!.manifest_uri as string),
        'utf8',
      ),
    )
    expect(manifest.look).toMatchObject({ look_sha256: id, source })
    expect(manifest.source_raw.sha256).toBe(LOCKED_FIXTURE_SHA256)
    expect(manifest.output).toMatchObject({
      format: 'jpeg',
      dimensions: { width: 4032, height: 3024 },
    })
    const jpeg = await readFile(
      (exported.envelope.result!.output as { path: string }).path,
    )
    expect(createHash('sha256').update(jpeg).digest('hex')).toBe(
      manifest.output.sha256,
    )
  }, 120_000)

  it('ingests a recipe and renders, verifies, replays and compiles it', async () => {
    const recipe = {
      schema: 'lumaforge.recipe.v1',
      title: 'Warm Skin',
      control_points: [
        { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] },
        { source: [0.2, 0.4, 0.7], target: [0.16, 0.42, 0.74] },
        { source: [0.5, 0.5, 0.5], target: [0.52, 0.5, 0.48] },
      ],
    }
    const file = join(cwd, 'warm-skin.json')
    await writeFile(file, JSON.stringify(recipe))
    const added = await cli.run('look', 'ingest', file)
    expect(added.code, added.stdout).toBe(0)
    const source = {
      kind: 'file',
      format: 'recipe',
      filename: 'warm-skin.json',
    }
    expect(added.envelope.result).toMatchObject({
      title: 'Warm Skin',
      contract_source: 'format-rule',
      source,
    })
    const id = added.envelope.result!.look_sha256 as string
    const init = await cli.run('session', 'init', '--source', FIXTURE_PATH)
    expect(init.code, init.stdout).toBe(0)
    const session = init.envelope.result!.id as string
    const contract = {
      role: 'display-look',
      input_profile: 'display-srgb',
      output_gamut: 'srgb-rec709',
      output_transfer: 'srgb',
      output_range: 'full',
    }
    const preview = await cli.run(
      'render',
      'preview',
      '--session',
      session,
      '--params-json',
      JSON.stringify({ look: { path: file, contract } }),
    )
    expect(preview.code, preview.stdout).toBe(0)
    const previewPath = fileURLToPath(
      preview.envelope.result!.manifest_uri as string,
    )
    const exported = await cli.run(
      'render',
      'export',
      '--session',
      session,
      '--params-json',
      JSON.stringify({ look: { id } }),
      '--output',
      'warm-skin',
    )
    expect(exported.code, exported.stdout).toBe(0)
    const exportPath = fileURLToPath(
      exported.envelope.result!.manifest_uri as string,
    )
    for (const path of [previewPath, exportPath]) {
      const manifest = JSON.parse(await readFile(path, 'utf8'))
      expect(manifest.look).toMatchObject({ look_sha256: id, source })
      expect(
        manifest.color_graph.descriptor.steps.find(
          (step: { kind: string }) => step.kind === 'lut3d',
        ),
      ).toMatchObject({
        operator: 'recipe-rbf',
        operator_version: 1,
        size: 33,
        params: { control_points: recipe.control_points },
      })
      const verify = await cli.run('manifest', 'verify', path)
      expect(verify.code, verify.stdout).toBe(0)
      expect(verify.envelope.result).toMatchObject({ valid: true })
      const show = await cli.run('manifest', 'show', path)
      expect(show.code, show.stdout).toBe(0)
    }
    const replayed = await cli.run(
      'render',
      'replay',
      '--session',
      session,
      '--manifest',
      previewPath,
      '--name',
      'warm-skin-replay',
    )
    expect(replayed.code, replayed.stdout).toBe(0)
    expect(replayed.envelope.result).toMatchObject({
      reproduced: true,
      look_source_reproduced: true,
    })
    // Another workspace holds neither the store nor the cache: the recipe
    // file given beside the manifest must reproduce the recorded look.
    const elsewhere = await createTempDir('lmfg-recipe-elsewhere-')
    try {
      await copyFile(file, join(elsewhere, 'warm-skin.json'))
      const foreign = await createCliHarness(elsewhere).run(
        'render',
        'replay',
        '--manifest',
        previewPath,
        '--source',
        FIXTURE_PATH,
        '--lut',
        'warm-skin.json',
      )
      expect(foreign.code, foreign.stdout).toBe(0)
      expect(foreign.envelope.result).toMatchObject({ reproduced: true })
    } finally {
      await rm(elsewhere, { recursive: true, force: true })
    }
    for (const target of ['panasonic-lumix-cube', 'adobe-rgbtable-xmp']) {
      const compiled = await cli.run(
        'look',
        'compile',
        id,
        '--target',
        target,
        '--accept-approximate',
      )
      expect(compiled.code, compiled.stdout).toBe(0)
      const artifact = compiled.envelope.result!.artifact as { path: string }
      const verified = await cli.run(
        'look',
        'verify',
        '--artifact',
        artifact.path,
        '--look',
        id,
      )
      expect(verified.code, verified.stdout).toBe(0)
      expect(verified.envelope.result).toMatchObject({
        results: [{ comparison: { status: 'match' } }],
      })
    }
  }, 240_000)
})
