// @vitest-environment node
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  renderManifest,
  seal,
  sessionRecord,
} from '../test-support/workspace-records'
import { TOOLS } from '../tools'

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BIN = join(PACKAGE_DIR, 'bin', 'lmfg-mcp.mjs')
const DIST = join(PACKAGE_DIR, 'dist', 'index.js')
const CLI_DIST = join(PACKAGE_DIR, '..', 'lmfg-cli', 'dist', 'index.js')

const distReady = existsSync(DIST) && existsSync(CLI_DIST)
if (!distReady && process.env.LMFG_REQUIRE_FIXTURE === '1') {
  throw new Error(
    `LMFG_REQUIRE_FIXTURE is set but the MCP e2e needs built packages: run pnpm cli:build (missing ${
      existsSync(DIST) ? CLI_DIST : DIST
    }).`,
  )
}
const describeWithDist = distReady ? describe : describe.skip

describeWithDist('lmfg-mcp over stdio', () => {
  let cwd: string
  let client: Client
  let transport: StdioClientTransport

  beforeAll(async () => {
    cwd = await realpath(await mkdtemp(join(tmpdir(), 'lmfg-mcp-e2e-')))
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, '--cwd', cwd],
      stderr: 'pipe',
    })
    client = new Client({ name: 'lmfg-mcp-e2e', version: '0.0.0' })
    await client.connect(transport)
  })

  afterAll(async () => {
    await client.close()
    await rm(cwd, { recursive: true, force: true })
  })

  it('serves every CLI tool and both MCP-native tools with an input schema', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        ...TOOLS.map((tool) => tool.name),
        'lmfg_export_detail',
        'lmfg_image_read',
      ].sort(),
    )
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object')
      expect(tool.description).toContain('lmfg')
    }
  })

  it('runs a successful tool and returns the CLI envelope as structured content', async () => {
    const result = await client.callTool({
      name: 'lmfg_version',
      arguments: {},
    })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({
      schema: 'lmfg.version.v1',
      ok: true,
      exit_code: 0,
    })
    const text = (result.content as Array<{ type: string; text: string }>)[0]
    expect(JSON.parse(text.text)).toMatchObject({ ok: true })
  })

  it('inspects and ingests a two-point linear P3 Camera Raw profile over stdio', async () => {
    const file = 'linear-p3.xmp'
    const digest = '5B6ECFA2864866C9818C5BC98560DE52'
    const payload =
      'U000085%#hugQS019rr019rr02iSS003r@@3r-@@J3rZf(zno1000000000000000000000000000000ftqTb4x-j'
    await writeFile(
      join(cwd, file),
      `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"><rdf:Description crs:RGBTable="${digest}" crs:Table_${digest}="${payload}"/></rdf:RDF>`,
    )
    const signal = { gamut: 'display-p3', transfer: 'linear', range: 'full' }
    const fields = {
      authored_for: 'adobe-camera-raw',
      base_rendering: 'linear-clip-srgb',
      contract_source: 'format-rule',
      contract: { role: 'display-look', input: signal, output: signal },
    }
    const inspect = await client.callTool({
      name: 'lmfg_look_inspect',
      arguments: { file },
    })
    expect(inspect.structuredContent).toMatchObject({
      ok: true,
      result: { ...fields, format: 'adobe-xmp' },
    })
    const added = await client.callTool({
      name: 'lmfg_look_ingest',
      arguments: { file, format: 'adobe-xmp' },
    })
    expect(added.structuredContent).toMatchObject({
      ok: true,
      result: {
        ...fields,
        source: { format: 'adobe-xmp' },
        renditions: { hdr: 'none' },
      },
    })
  })

  it('preserves malformed cube declarations through the real inspection and validation tools', async () => {
    const lut = 'bad-profile.cube'
    const contract = {
      role: 'display-look',
      input_profile: 'unregistered',
      input_gamut: 'srgb-rec709',
      input_transfer: 'srgb',
      input_range: 'full',
    }
    await writeFile(
      join(cwd, lut),
      [
        '# LUMAFORGE_ROLE=display-look',
        '# LUMAFORGE_INPUT_PROFILE=unregistered',
        '# LUMAFORGE_INPUT_GAMUT=srgb-rec709',
        '# LUMAFORGE_INPUT_TRANSFER=srgb',
        '# LUMAFORGE_INPUT_RANGE=full',
        'LUT_3D_SIZE 17',
        ...Array.from({ length: 17 ** 3 }).fill('0 0 0'),
      ].join('\n'),
    )
    const inspected = await client.callTool({
      name: 'lmfg_look_inspect',
      arguments: { file: lut },
    })
    expect(inspected.structuredContent).toMatchObject({
      ok: true,
      result: {
        resolution: { kind: 'unknown' },
        valid: false,
        validation_errors: expect.arrayContaining([
          expect.stringContaining('LUMAFORGE_INPUT_PROFILE'),
        ]),
      },
    })
    const validated = await client.callTool({
      name: 'lmfg_look_ingest',
      arguments: { file: lut, contract },
    })
    expect(validated.structuredContent).toMatchObject({
      ok: false,
      error: {
        code: 'look.contract.invalid',
        details: {
          issues: expect.arrayContaining([expect.stringMatching(/profile/i)]),
        },
      },
    })
  })

  it('exposes the effective range and assumption through inspect, ingest and show over stdio', async () => {
    const file = 'assumed.cube'
    await writeFile(
      join(cwd, file),
      [
        '# LUMAFORGE_ROLE=display-look',
        '# LUMAFORGE_INPUT_PROFILE=display-srgb',
        '# LUMAFORGE_INPUT_RANGE=unknown',
        'LUT_3D_SIZE 17',
        ...Array.from({ length: 17 ** 3 }).fill('0 0 0'),
      ].join('\n'),
    )
    const view = {
      contract: { input: { range: 'full' } },
      assumptions: ['input-range-assumed-full'],
    }
    const inspected = await client.callTool({
      name: 'lmfg_look_inspect',
      arguments: { file },
    })
    expect(inspected.structuredContent).toMatchObject({
      ok: true,
      result: view,
    })
    const ingested = await client.callTool({
      name: 'lmfg_look_ingest',
      arguments: { file },
    })
    expect(ingested.structuredContent).toMatchObject({ ok: true, result: view })
    const {
      result: { look_sha256 },
    } = z
      .object({ result: z.object({ look_sha256: z.string() }) })
      .parse(ingested.structuredContent)
    const shown = await client.callTool({
      name: 'lmfg_look_show',
      arguments: { look: look_sha256 },
    })
    expect(shown.structuredContent).toMatchObject({
      ok: true,
      result: { ...view, look_sha256 },
    })
  })

  it('inspects, ingests and shows a recipe document over stdio', async () => {
    const file = 'warm.recipe'
    const controlPoints = [
      { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] },
    ]
    await writeFile(
      join(cwd, file),
      JSON.stringify({
        schema: 'lumaforge.recipe.v1',
        size: 9,
        control_points: controlPoints,
      }),
    )
    const view = {
      format: 'recipe',
      contract_source: 'format-rule',
      title: 'warm.recipe',
    }
    const inspected = await client.callTool({
      name: 'lmfg_look_inspect',
      arguments: { file, format: 'recipe' },
    })
    expect(inspected.structuredContent).toMatchObject({
      ok: true,
      result: { ...view, size: 9 },
    })
    const ingested = await client.callTool({
      name: 'lmfg_look_ingest',
      arguments: { file, format: 'recipe' },
    })
    expect(ingested.structuredContent).toMatchObject({
      ok: true,
      result: { source: { format: 'recipe', filename: file } },
    })
    const {
      result: { look_sha256 },
    } = z
      .object({ result: z.object({ look_sha256: z.string() }) })
      .parse(ingested.structuredContent)
    const shown = await client.callTool({
      name: 'lmfg_look_show',
      arguments: { look: look_sha256 },
    })
    expect(shown.structuredContent).toMatchObject({
      ok: true,
      result: {
        look_sha256,
        operator: {
          kind: 'recipe-rbf',
          size: 9,
          params: { control_points: controlPoints },
        },
      },
    })
  })

  it('compiles an explicitly declared LUMIX file and verifies the physical artifact over stdio', async () => {
    const file = 'card.cube'
    await writeFile(
      join(cwd, file),
      `TITLE "Card"\nLUT_3D_SIZE 2\n${'0.2 0.4 0.6\n'.repeat(8)}`,
    )
    const ingested = await client.callTool({
      name: 'lmfg_look_ingest',
      arguments: {
        file,
        format: 'lumix-cube',
        contract: {
          role: 'technical-output',
          output_gamut: 'srgb-rec709',
          output_transfer: 'srgb',
          output_range: 'full',
        },
      },
    })
    const {
      result: { look_sha256: look },
    } = z
      .object({ result: z.object({ look_sha256: z.string() }) })
      .parse(ingested.structuredContent)
    const compiled = await client.callTool({
      name: 'lmfg_look_compile',
      arguments: { look, target: 'panasonic-lumix-cube' },
    })
    expect(compiled.structuredContent).toMatchObject({
      ok: true,
      schema: 'lmfg.look.compile.v1',
      result: { fidelity: { verdict: 'exact' } },
    })
    const {
      result: {
        artifact: { path },
      },
    } = z
      .object({
        result: z.object({ artifact: z.object({ path: z.string() }) }),
      })
      .parse(compiled.structuredContent)
    const verify = () =>
      client.callTool({
        name: 'lmfg_look_verify',
        arguments: { artifact: path },
      })
    expect((await verify()).structuredContent).toMatchObject({
      ok: true,
      schema: 'lmfg.look.verify.v1',
      result: { results: [{ comparison: { status: 'match' } }] },
    })
    const external = join(cwd, 'third-party.cube')
    await writeFile(external, await readFile(join(cwd, file)))
    expect(
      (
        await client.callTool({
          name: 'lmfg_look_verify',
          arguments: { artifact: external, look, format: 'lumix-cube' },
        })
      ).structuredContent,
    ).toMatchObject({
      ok: true,
      result: {
        results: [
          {
            recorded_report_sha256: null,
            comparison: null,
            report: { verdict: 'exact' },
          },
        ],
      },
    })
    await writeFile(path, 'damaged')
    expect((await verify()).structuredContent).toMatchObject({
      ok: false,
      error: { code: 'verify.mismatch' },
    })
  }, 10_000)

  it('compiles a Camera Raw profile with a target option and verifies it over stdio', async () => {
    const file = 'neon.xmp'
    await writeFile(
      join(cwd, file),
      await readFile(
        new URL(
          '../../../look-compiler/src/testing/neon-pink-and-blue.xmp',
          import.meta.url,
        ),
      ),
    )
    const compiled = await client.callTool({
      name: 'lmfg_look_compile',
      arguments: {
        look: file,
        target: 'adobe-rgbtable-xmp',
        target_options: { grid: 64 },
      },
    })
    expect(compiled.structuredContent).toMatchObject({
      ok: true,
      schema: 'lmfg.look.compile.v1',
      result: {
        target: { id: 'adobe-rgbtable-xmp' },
        artifact: { media_type: 'application/rdf+xml' },
        delivery: { kind: 'camera-raw-profiles', path: null },
      },
    })
    const {
      result: {
        artifact: { path },
      },
    } = z
      .object({
        result: z.object({ artifact: z.object({ path: z.string() }) }),
      })
      .parse(compiled.structuredContent)
    expect(
      (
        await client.callTool({
          name: 'lmfg_look_verify',
          arguments: { artifact: path },
        })
      ).structuredContent,
    ).toMatchObject({
      ok: true,
      schema: 'lmfg.look.verify.v1',
      result: { results: [{ comparison: { status: 'match' } }] },
    })
    expect(
      (
        await client.callTool({
          name: 'lmfg_look_compile',
          arguments: {
            look: file,
            target: 'adobe-rgbtable-xmp',
            target_options: { grid: 48 },
          },
        })
      ).structuredContent,
    ).toMatchObject({ ok: false, error: { code: 'args.invalid' } })
  }, 20_000)

  it('forwards mixed-case SHA-256 and invalid digests to the CLI fetch protocol', async () => {
    const bytes = [
      '# LUMAFORGE_ROLE=display-look',
      '# LUMAFORGE_INPUT_PROFILE=display-srgb',
      'LUT_3D_SIZE 17',
      ...Array.from({ length: 17 ** 3 }).fill('0 0 0'),
    ].join('\n')
    const hash = createHash('sha256').update(bytes).digest('hex')
    const root = join(cwd, 'mcp-fetch-cache')
    await mkdir(join(root, 'sources'), { recursive: true })
    await writeFile(join(root, 'sources', `${hash}.cube`), bytes)
    const fetchLook = (sha256: string) =>
      client.callTool({
        name: 'lmfg_look_fetch',
        arguments: {
          workspace: root,
          url: 'https://example.invalid/download.php',
          sha256,
        },
      })
    for (const digest of [
      hash.toUpperCase(),
      hash.slice(0, 32).toUpperCase() + hash.slice(32),
    ]) {
      const result = await fetchLook(digest)
      expect(result.structuredContent).toMatchObject({
        ok: true,
        result: {
          cached: true,
          sha256: hash,
          source: { filename: `${hash}.cube` },
        },
      })
    }
    expect((await fetchLook('invalid')).structuredContent).toMatchObject({
      ok: false,
      error: { code: 'args.invalid' },
    })
  })

  it('maps CLI failures to isError with the CLI error code', async () => {
    const result = await client.callTool({
      name: 'lmfg_session_status',
      arguments: { session: 'sess_missing' },
    })
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: expect.stringMatching(/session|not_found|file/) },
    })
  })

  it('rejects invalid tool input before reaching the CLI', async () => {
    const invalid = await client.callTool({
      name: 'lmfg_schema_show',
      arguments: {},
    })
    expect(invalid.isError).toBe(true)
    expect(
      (invalid.content as Array<{ type: string; text: string }>)[0].text,
    ).toMatch(/invalid|id/i)
    const shown = await client.callTool({
      name: 'lmfg_schema_show',
      arguments: { id: 'lmfg.objective.v1' },
    })
    expect(shown.isError).toBeFalsy()
    expect(shown.structuredContent).toMatchObject({
      result: { id: 'lmfg.objective.v1' },
    })
  })

  it('delivers a verified export crop as lossless PNG over real SDK stdio transport', async () => {
    const dir = join(cwd, '.lmfg', 'sessions', 'sess_detail')
    await mkdir(join(dir, 'exports'), { recursive: true })
    const full = { width: 32, height: 24 }
    const pixels = Buffer.from(
      Array.from(
        { length: full.width * full.height * 3 },
        (_, index) => (index * 37 + Math.floor(index / 32) * 11) % 256,
      ),
    )
    const jpeg = await sharp(pixels, { raw: { ...full, channels: 3 } })
      .withMetadata({ orientation: 1 })
      .jpeg({ quality: 87 })
      .toBuffer()
    const digest = (bytes: Buffer) =>
      createHash('sha256').update(bytes).digest('hex')
    const source = { sha256: 'a'.repeat(64), byte_size: 123 }
    const manifest = seal(
      renderManifest({
        kind: 'export',
        source,
        decoded: full,
        output: { filename: 'final.jpg', sha256: digest(jpeg), ...full },
        parent: 'b'.repeat(64),
      }),
    )
    const manifestSha = manifest.manifest_sha256
    await writeFile(
      join(dir, 'session.json'),
      JSON.stringify(sessionRecord('sess_detail', source)),
    )
    await writeFile(join(dir, 'exports', 'final.jpg'), jpeg)
    await writeFile(
      join(dir, 'exports', 'final.manifest.json'),
      JSON.stringify(manifest),
    )
    const region = { x: 3, y: 5, width: 17, height: 11 }
    const result = await client.callTool({
      name: 'lmfg_export_detail',
      arguments: {
        session: 'sess_detail',
        export_name: 'final',
        region,
      },
    })
    expect(result.isError).toBe(false)
    expect(result.structuredContent).toMatchObject({
      schema: 'lmfg.export.detail.v1',
      ok: true,
      result: {
        export_manifest_sha256: manifestSha,
        input_jpeg_sha256: digest(jpeg),
        region,
        width: 17,
        height: 11,
        mime_type: 'image/png',
      },
    })
    const content = result.content as Array<{
      type: string
      mimeType?: string
      data?: string
    }>
    const image = content.find((part) => part.type === 'image')!
    expect(image.mimeType).toBe('image/png')
    const png = Buffer.from(image.data!, 'base64')
    const output = (
      result.structuredContent as { result: { uri: string; sha256: string } }
    ).result
    expect(await readFile(fileURLToPath(output.uri))).toEqual(png)
    expect(output.sha256).toBe(digest(png))
    const fullPixels = await sharp(jpeg).removeAlpha().raw().toBuffer()
    const expected = Buffer.alloc(region.width * region.height * 3)
    for (let row = 0; row < region.height; row += 1) {
      const start = ((region.y + row) * full.width + region.x) * 3
      fullPixels.copy(
        expected,
        row * region.width * 3,
        start,
        start + region.width * 3,
      )
    }
    expect(await sharp(png).removeAlpha().raw().toBuffer()).toEqual(expected)
    const missingDecoderClient = new Client({
      name: 'missing-decoder',
      version: 'test',
    })
    try {
      await missingDecoderClient.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ['--no-addons', BIN, '--cwd', cwd],
          stderr: 'pipe',
        }),
      )
      expect(
        (
          await missingDecoderClient.callTool({
            name: 'lmfg_version',
            arguments: {},
          })
        ).isError,
      ).toBeFalsy()
      const unavailable = await missingDecoderClient.callTool({
        name: 'lmfg_export_detail',
        arguments: { session: 'sess_detail', export_name: 'final', region },
      })
      expect(unavailable.isError).toBe(true)
      expect(unavailable.structuredContent).toMatchObject({
        error: {
          code: 'export_detail.refused',
          message: expect.stringMatching(/Sharp.*install/i),
        },
      })
    } finally {
      await missingDecoderClient.close()
    }
    const refused = await client.callTool({
      name: 'lmfg_export_detail',
      arguments: {
        session: 'sess_detail',
        export_name: 'final',
        region: { x: 31, y: 0, width: 2, height: 1 },
      },
    })
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({
      error: { code: 'export_detail.refused' },
    })
    expect(
      (refused.content as Array<{ type: string }>).every(
        (part) => part.type !== 'image',
      ),
    ).toBe(true)
    await writeFile(
      join(dir, 'exports', 'final.jpg'),
      Buffer.concat([jpeg, Buffer.from('drift')]),
    )
    const tampered = await client.callTool({
      name: 'lmfg_export_detail',
      arguments: {
        session: 'sess_detail',
        export_name: 'final',
        region,
      },
    })
    expect(tampered.isError).toBe(true)
    expect(tampered.structuredContent).toMatchObject({
      error: { message: expect.stringMatching(/hash/i) },
    })
  })
  it('exits cleanly when stdin closes', async () => {
    const child = spawn(process.execPath, [BIN, '--cwd', cwd], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    const exited = new Promise<number | null>((resolve) => {
      child.on('exit', (code) => resolve(code))
    })
    child.stdin.end()
    expect(await exited).toBe(0)
    expect(stderr).not.toMatch(/unsettled top-level await/i)
  })
})
