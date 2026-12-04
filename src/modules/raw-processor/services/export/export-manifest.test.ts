import { createHash } from 'node:crypto'

import type {
  ColorGraphIntent,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import {
  createRowBandProcessor,
  createTableLook,
  generateIdentityLUT,
  NEUTRAL_SELECTIVE_COLOR,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import type { FileBackedOutputResult } from '@lumaforge/render-engine/export'
import { createBlobOutputResult } from '@lumaforge/render-engine/export'
import type {
  IdentifiedLook,
  RenderManifest,
} from '@lumaforge/render-engine/manifest'
import {
  canonicalizeJson,
  captureRenderGraph,
  colorGraphIdentity,
  parseRenderManifest,
} from '@lumaforge/render-engine/manifest'
import { describe, expect, it, vi } from 'vitest'

import {
  createTestSession,
  testActiveLook,
} from '~/modules/raw-processor/test-support/builders'

import type { ActiveLook } from '../../model/active-look'
import type { ExportResult } from '../../model/export-result'
import { createExportResult } from '../../model/export-result'
import { activeLookFromSource, confirmedLookOf } from '../look/active-look'
import type { BuildExportManifestInput } from './export-manifest'
import {
  buildManifestForExportResult,
  ExportManifestUnavailableError,
  resolveExportEnvironment,
  sealExportResultManifest,
} from './export-manifest'
import {
  createExportDeliveryGuard,
  downloadExportResult,
  openExportDelivery,
} from './export-result-actions'
import type { ExportResultIdentityInput } from './export-result-identity'
import { captureExportResultIdentity } from './export-result-identity'

const EXPOSURE = {
  ev: -0.2,
  multiplier: 2 ** -0.2,
  source: 'dng-baseline' as const,
}
const PRODUCED_AT = new Date('2026-09-05T00:00:00Z')

function params(overrides: Partial<ColorGraphIntent> = {}): ColorGraphIntent {
  return {
    intensity: 1,

    userExposureEv: 0.3,
    userContrast: 12,
    userHighlights: -5,
    userShadows: 4,
    userWhites: 0,
    userBlacks: 1,
    userTemperature: 8,
    userTint: -2,
    userSaturation: 3,
    userVibrance: 6,
    selectiveColor: NEUTRAL_SELECTIVE_COLOR,
    ...overrides,
  }
}

const LOOK_SOURCE = {
  kind: 'file',
  format: 'cube',
  filename: 'look.cube',
  sha256: 'a'.repeat(64),
} as const
const CONFIRMED_LOOK = testActiveLook({
  title: 'Look',
  filename: 'look.cube',
  source: LOOK_SOURCE,
})
const LOOK_LUT = confirmedLookOf(CONFIRMED_LOOK)!

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** A delivered 4x2 result for `intent`, its source, and what seals it. */
function setup({
  intent = params(),
  lut = null,
  activeLook = null,
  identity = {},
}: {
  intent?: ColorGraphIntent
  lut?: IdentifiedLook | null
  activeLook?: ActiveLook | null
  identity?: Partial<ExportResultIdentityInput>
} = {}) {
  const jpegBytes = new TextEncoder().encode('jpeg-bytes')
  const sourceBytes = new TextEncoder().encode('raw-bytes')
  const sourceFile = new File([sourceBytes], 'frame.arw', {
    lastModified: 1_000,
  })
  const graph = resolveExportColorGraph({
    ...intent,
    look: lut,
    rawRenderExposure: EXPOSURE,
  })
  if (!graph.supported) throw new Error(graph.message)
  const result = createExportResult({
    output: createBlobOutputResult({
      blob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      filename: 'frame_fullres.jpg',
    }),
    kind: 'full-resolution',
    filename: 'frame_fullres.jpg',
    width: 4,
    height: 2,
    now: () => 123,
    copyCapability: {
      mode: 'unavailable',
      reasonCode: 'clipboard-unsupported',
    },
    identity: captureExportResultIdentity({
      resultKind: 'full-resolution',
      attemptId: 'attempt-1',
      sessionId: 'session-1',
      sourceFile,
      intent,
      lut,
      rawRenderExposure: EXPOSURE,
      geometry: null,
      ...identity,
    }),
  })
  const input: BuildExportManifestInput = {
    result,
    sourceFile,
    descriptor: captureRenderGraph(graph).descriptor,
    sourceDimensions: { width: 4, height: 2 },
    activeLook,
    policy: { kind: 'export-full', row_slice: 256, concurrency: 2 },
    environment: resolveExportEnvironment('desktop'),
    now: () => PRODUCED_AT,
  }
  return { jpegBytes, sourceBytes, graph, input }
}

describe('buildManifestForExportResult', () => {
  it('hashes the source and the delivered JPEG and seals the record', async () => {
    const { input, jpegBytes, sourceBytes } = setup()

    const manifest = await buildManifestForExportResult(input)

    expect(manifest).toMatchObject({
      kind: 'export',
      source_raw: {
        sha256: sha256(sourceBytes),
        byte_size: sourceBytes.byteLength,
        filename: 'frame.arw',
        decoded_dimensions: { width: 4, height: 2 },
      },
      manifest_version: 2,
      look: null,
      policy: { kind: 'export-full', row_slice: 256, concurrency: 2 },
      output: {
        sha256: sha256(jpegBytes),
        filename: 'frame_fullres.jpg',
        quality: 92,
      },
      produced_at: '2026-09-05T00:00:00.000Z',
    })
  })

  it('refuses to seal a look whose contract is not confirmed', async () => {
    const { input } = setup({ activeLook: testActiveLook({ contract: null }) })

    await expect(buildManifestForExportResult(input)).rejects.toMatchObject({
      reason: 'lut-unconfirmed',
    })
  })

  it.each([
    [
      'carries no request identity',
      (input: BuildExportManifestInput) => {
        const { identity: _identity, ...anonymous } = input.result
        return { ...input, result: anonymous as unknown as ExportResult }
      },
    ],
    [
      'is sealed against a source file other than its own',
      (input: BuildExportManifestInput) => ({
        ...input,
        sourceFile: new File(['raw-bytes'], 'frame.arw', {
          lastModified: 2_000,
        }),
      }),
    ],
  ])('refuses to seal a result that %s', async (_name, change) => {
    const { input } = setup()

    const sealing = buildManifestForExportResult(change(input))

    await expect(sealing).rejects.toBeInstanceOf(ExportManifestUnavailableError)
    await expect(sealing).rejects.toMatchObject({ reason: 'internal' })
  })

  it('refuses to seal a full-resolution request without a pinned exposure', async () => {
    const { input } = setup({ identity: { rawRenderExposure: null } })

    await expect(buildManifestForExportResult(input)).rejects.toMatchObject({
      reason: 'internal',
    })
  })

  it('uses the hash recorded at write time for file-backed output and never reopens it', async () => {
    const { input, jpegBytes } = setup()
    const openBlob = vi.fn(async () => new Blob([jpegBytes]))
    const output: FileBackedOutputResult = {
      kind: 'file-backed',
      exportId: 'export-1',
      filename: 'frame_fullres.jpg',
      byteLength: jpegBytes.byteLength,
      mimeType: 'image/jpeg',
      sha256: sha256(jpegBytes),
      openBlob,
    }
    const seal = (result: ExportResult) =>
      buildManifestForExportResult({ ...input, result })

    const manifest = await seal({ ...input.result, output })
    expect(manifest.output.sha256).toBe(sha256(jpegBytes))
    const { sha256: _unrecorded, ...unhashed } = output
    await expect(
      seal({ ...input.result, output: unhashed }),
    ).rejects.toMatchObject({ reason: 'output-unhashed' })
    expect(openBlob).not.toHaveBeenCalled()
  })

  it('records the request the result answers, not values changed while it seals', async () => {
    const intent = params({ intensity: 0.37, userExposureEv: 0.4 })
    const { input } = setup({
      intent,
      identity: {
        rawRenderExposure: {
          ev: 0.5,
          multiplier: 2 ** 0.5,
          source: 'image-statistics',
        },
        geometry: { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], constrainCrop: false },
      },
    })
    // The record the request was captured from moves on while sealing waits.
    Object.assign(intent, { intensity: 1, userExposureEv: -2 })

    const manifest = await buildManifestForExportResult(input)

    expect(manifest.render_params).toMatchObject({
      exposure_ev: 0.4,
      intensity: 0.37,
      raw_render_exposure_ev: 0.5,
      raw_render_exposure_source: 'image-statistics',
      geometry: {
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        constrain_crop: false,
        output: { width: 4, height: 2 },
      },
    })
  })
})

describe('buildManifestForExportResult current record', () => {
  const SHIFTED_HSL = {
    ...NEUTRAL_SELECTIVE_COLOR,
    red: { hue: 10, saturation: 0, lightness: 0 },
    blue: { hue: 0, saturation: -30, lightness: 5 },
  }

  function expectCurrentRecord(
    manifest: RenderManifest,
    graph: SupportedExportColorGraphDescriptor,
    intent: ColorGraphIntent,
    shape: { selectiveColor: boolean; geometry: boolean },
  ): void {
    // The seal the writer produced covers the record exactly as written.
    const { manifest_sha256: seal, ...unsealed } = manifest
    expect(seal).toBe(sha256(canonicalizeJson(unsealed)))

    // A strict reader takes the record as written, in memory and as JSON.
    const parsed = parseRenderManifest(manifest)
    expect(parsed).toEqual({ ok: true, manifest })
    expect(parsed.ok && parsed.manifest).toBe(manifest)
    const fromJson = JSON.parse(JSON.stringify(manifest)) as unknown
    expect(fromJson).toEqual(manifest)
    expect(parseRenderManifest(fromJson)).toEqual({
      ok: true,
      manifest: fromJson,
    })

    expect(manifest.color_graph).toEqual(colorGraphIdentity(graph))

    // Complete executable sections; neutral HSL and unapplied geometry are
    // the only omissions, and nothing the color graph never reads is written.
    const renderParams = manifest.render_params
    expect(Object.keys(renderParams).sort()).toEqual(
      [
        'color_balance',
        'exposure_ev',
        ...(shape.geometry ? ['geometry'] : []),
        'intensity',
        'raw_render_exposure_ev',
        'raw_render_exposure_source',
        'saturation',
        ...(shape.selectiveColor ? ['selective_color'] : []),
        'tone_curve',
      ].sort(),
    )
    expect(renderParams).toMatchObject({
      exposure_ev: intent.userExposureEv,
      tone_curve: {
        contrast: intent.userContrast,
        highlights: intent.userHighlights,
        shadows: intent.userShadows,
        whites: intent.userWhites,
        blacks: intent.userBlacks,
      },
      color_balance: {
        temperature: intent.userTemperature,
        tint: intent.userTint,
      },
      saturation: {
        saturation: intent.userSaturation,
        vibrance: intent.userVibrance,
      },
      intensity: intent.intensity,
      raw_render_exposure_ev: EXPOSURE.ev,
      raw_render_exposure_source: EXPOSURE.source,
    })
    expect(Object.keys(renderParams.tone_curve ?? {}).sort()).toEqual([
      'blacks',
      'contrast',
      'highlights',
      'shadows',
      'whites',
    ])
    expect(Object.keys(renderParams.color_balance ?? {}).sort()).toEqual([
      'temperature',
      'tint',
    ])
    expect(Object.keys(renderParams.saturation ?? {}).sort()).toEqual([
      'saturation',
      'vibrance',
    ])
    if (shape.selectiveColor) {
      expect(renderParams.selective_color).toEqual(intent.selectiveColor)
    }

    expect(manifest.calibration).toBeNull()
  }

  it('writes a neutral record with HSL omitted', async () => {
    const intent = params(NEUTRAL_USER_COLOR_INTENT)
    const { graph, input } = setup({ intent })

    const manifest = await buildManifestForExportResult(input)

    expectCurrentRecord(manifest, graph, intent, {
      selectiveColor: false,
      geometry: false,
    })
  })

  it('writes an edited record with every section complete', async () => {
    const intent = params({ selectiveColor: SHIFTED_HSL })
    const { graph, input } = setup({ intent })

    const manifest = await buildManifestForExportResult(input)

    expectCurrentRecord(manifest, graph, intent, {
      selectiveColor: true,
      geometry: false,
    })
  })

  it('records the selected LUT file and its confirmed contract', async () => {
    const intent = params({ intensity: 0.37 })
    const { graph, input } = setup({
      intent,
      lut: LOOK_LUT,
      activeLook: CONFIRMED_LOOK,
    })

    const manifest = await buildManifestForExportResult(input)

    expectCurrentRecord(manifest, graph, intent, {
      selectiveColor: false,
      geometry: false,
    })
    expect(manifest.look).toEqual({
      look_sha256: input.result.identity.lookSha256,
      source: LOOK_SOURCE,
    })
    expect(manifest.color_graph.descriptor.lut_profile).toEqual(
      LOOK_LUT.contract,
    )
  })

  it('scans a 65³ look once at acquisition and once at render capture through sealing and guarded download', async () => {
    // The worker's answer: the look resolved from a 65³ table and its record.
    const table = generateIdentityLUT(65)
    const contract = {
      role: 'display-look',
      inputProfile: 'display-srgb',
    } as const
    const resolved = createTableLook(table, contract)
    if (!resolved.ok) throw new Error(resolved.issues[0].message)
    const answered = testActiveLook({ table, source: LOOK_SOURCE })
    if (answered.state.kind !== 'look') throw new Error('Expected a look')
    const { record } = answered.state
    // A table digest reads the table's bytes through one view of its buffer.
    const typedArray = Object.getPrototypeOf(Float32Array.prototype) as {
      byteOffset: number
    }
    const scans = vi.spyOn(typedArray, 'byteOffset', 'get')
    const tableScans = () =>
      scans.mock.contexts.filter(
        (view) =>
          view instanceof Float32Array && view.length === table.data.length,
      ).length
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    try {
      // The page acquires it: its own copy, hashed once.
      const activeLook = activeLookFromSource(
        {
          kind: 'look',
          look: resolved.look,
          record,
          contract: answered.state.contract,
          declared: table.profileResolution,
          format: 'cube',
        },
        { bytes: new Uint8Array(), filename: 'look.cube' },
        'file',
        null,
      )
      const lut = confirmedLookOf(activeLook)!
      expect(lut.lookSha256).toBe(record.look_sha256)
      expect(lut.operator.data.buffer).not.toBe(table.data.buffer)
      table.data[0] = 0.5
      table.domainMin[0] = -1
      expect(lut.operator.data[0]).toBe(0)
      expect(lut.operator.domainMin[0]).toBe(0)
      expect(tableScans()).toBe(1)
      scans.mockClear()
      const { input } = setup({ lut, activeLook })
      expect(tableScans()).toBe(1)
      const manifest = await buildManifestForExportResult(input)
      expect(manifest.look?.look_sha256).toBe(lut.lookSha256)
      expect(tableScans()).toBe(1)
      const result = sealExportResultManifest(input.result, {
        status: 'ready',
        manifest,
      })
      const live = {
        mounted: true,
        session: createTestSession({
          sourceFile: { file: input.sourceFile },
          exportState: { status: 'ready', result },
        }),
        graphVersion: 1,
        exportAttempt: result.identity.attemptId,
        intent: result.identity.colorIntent,
        lut,
      }
      const opened = openExportDelivery(result, live)
      if (opened.kind !== 'open') throw new Error(opened.refusal)
      const readLive = vi.fn(() => live)
      await downloadExportResult(result, {
        URL: Object.assign(class extends URL {}, {
          createObjectURL: () => 'blob:export',
          revokeObjectURL: () => {},
        }),
        guard: createExportDeliveryGuard(opened.ticket, readLive),
      })
      expect(click).toHaveBeenCalledOnce()
      expect(readLive.mock.calls.length).toBeGreaterThan(1)
      expect(tableScans()).toBe(1)
    } finally {
      click.mockRestore()
      scans.mockRestore()
    }
  })

  it('seals the captured red sample even when the live graph restores black before sealing', async () => {
    const activeLook = testActiveLook({
      table: generateIdentityLUT(65),
      source: LOOK_SOURCE,
    })
    const lut = confirmedLookOf(activeLook)!
    const { graph, input } = setup({
      intent: params(NEUTRAL_USER_COLOR_INTENT),
      lut,
      activeLook,
    })
    const step = graph.steps.find((step) => step.kind === 'lut3d')!
    expect(step.data).toBe(lut.operator.data)
    step.data[0] = 0.25
    const captured = captureRenderGraph(graph)
    const processor = createRowBandProcessor({
      graph: captured.graph,
      width: 1,
      rowBandRows: 1,
    })
    const black = new Float32Array(3)
    expect([...processor.processFloatRows(black, 1)]).toEqual([64, 0, 0])
    step.data[0] = 0

    const live = (result: ExportResult) => ({
      mounted: true,
      session: createTestSession({
        sourceFile: { file: input.sourceFile },
        exportState: { status: 'ready', result },
      }),
      graphVersion: 1,
      exportAttempt: result.identity.attemptId,
      intent: result.identity.colorIntent,
      lut,
    })
    const opened = openExportDelivery(input.result, live(input.result))
    if (opened.kind !== 'open') throw new Error(opened.refusal)
    const manifest = await buildManifestForExportResult({
      ...input,
      descriptor: captured.descriptor,
    })
    expect(
      manifest.color_graph.descriptor.steps.find(
        (step) => step.kind === 'lut3d',
      ),
    ).toMatchObject({
      data_sha256:
        '27cf8b19937fae1000dda694120debc37872e49e2f0164c072bf9eeec2c66754',
    })
    expect(manifest.look?.look_sha256).toBe(
      '3c5f94bdcde265a78a6cb31e100af67c4856654d4d3fc3f0a483e577c18f3bf9',
    )
    expect(manifest.look?.look_sha256).not.toBe(lut.lookSha256)
    expect(parseRenderManifest(manifest)).toEqual({ ok: true, manifest })
    const sealed = sealExportResultManifest(input.result, {
      status: 'ready',
      manifest,
    })
    const current = live(sealed)
    expect(openExportDelivery(sealed, current)).toEqual({
      kind: 'refused',
      refusal: 'input-changed',
    })
    // A delivery that opened before the asynchronous seal must see it too.
    await expect(
      downloadExportResult(input.result, {
        guard: createExportDeliveryGuard(opened.ticket, () => current),
      }),
    ).rejects.toMatchObject({ refusal: 'input-changed' })
  })

  it('writes an applied geometry and keeps the source frame apart from the output', async () => {
    const intent = params({ selectiveColor: SHIFTED_HSL })
    const matrix = [0.99, -0.04, 0.02, 0.04, 0.99, -0.01, 0, 0, 1]
    const { graph, input } = setup({
      intent,
      identity: { geometry: { matrix, constrainCrop: true } },
    })

    const manifest = await buildManifestForExportResult({
      ...input,
      sourceDimensions: { width: 4032, height: 3024 },
    })

    expectCurrentRecord(manifest, graph, intent, {
      selectiveColor: true,
      geometry: true,
    })
    expect(manifest.render_params.geometry).toEqual({
      matrix,
      constrain_crop: true,
      output: { width: 4, height: 2 },
    })
    // A geometried export delivers a smaller frame than the RAW it came from;
    // recording the output as the source's decoded size would describe a file
    // that never existed.
    expect(manifest.source_raw.decoded_dimensions).toEqual({
      width: 4032,
      height: 3024,
    })
    expect(manifest.output.dimensions).toEqual({ width: 4, height: 2 })
  })

  it('records the HDR gain map only on an export that wrote one', async () => {
    const plain = await buildManifestForExportResult(setup().input)
    const hdr = await buildManifestForExportResult(
      setup({ identity: { hdrGainMap: true } }).input,
    )

    expect(plain.output).not.toHaveProperty('hdr_gain_map')
    expect(hdr.output.hdr_gain_map).toEqual({
      format: 'iso-21496-1',
      gamut: 'rec2020',
      reference_white_nits: 203,
      nominal_peak_nits: 1000,
      quality: 98,
    })
    expect(parseRenderManifest(hdr)).toEqual({ ok: true, manifest: hdr })
  })
})

describe('sealExportResultManifest', () => {
  function sealingResult(): ExportResult {
    return { ...setup().input.result, manifestState: { status: 'sealing' } }
  }

  it('attaches a sealed manifest and keeps the result and its identity', async () => {
    const { input } = setup()
    const result = sealingResult()
    const manifest = await buildManifestForExportResult({ ...input, result })

    const sealed = sealExportResultManifest(result, {
      status: 'ready',
      manifest,
    })

    expect(sealed).toEqual({
      ...result,
      manifest,
      manifestState: { status: 'ready' },
    })
    expect(sealed.identity).toBe(result.identity)
    expect(sealed.output).toBe(result.output)
    expect(result.manifestState).toEqual({ status: 'sealing' })
  })

  it('records an unavailable manifest and keeps the identity', () => {
    const result = sealingResult()

    const sealed = sealExportResultManifest(result, {
      status: 'unavailable',
      reason: 'output-unhashed',
    })

    expect(sealed).toEqual({
      ...result,
      manifestState: { status: 'unavailable', reason: 'output-unhashed' },
    })
    expect(sealed).not.toHaveProperty('manifest')
    expect(sealed.identity).toBe(result.identity)
  })
})
