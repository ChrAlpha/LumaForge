import type {
  ExportColorGraphInput,
  SupportedExportColorGraphDescriptor,
} from './color-graph'
import { resolveExportColorGraph } from './color-graph'
import type { TransferFunctionId } from './log-encoding'
import { createRecipeLook } from './look'
import type { Mat3 } from './matrix'
import { getGamutMatrix, mat3Identity } from './matrix'
import { linearProPhotoToOklab, oklabToLinearProPhoto } from './oklab'
import type { LUTRole } from './registry'
import { createRowBandProcessor, readLookInput } from './row-band-processor'
import {
  CHROMA_CLAMP_HIGH,
  CHROMA_CLAMP_LOW,
  HUE_MAX_DELTA_RAD,
  NEUTRAL_SELECTIVE_COLOR,
  resolveSelectiveColorParams,
} from './selective-color'
import { NEUTRAL_USER_COLOR_INTENT } from './user-color-intent'

/** The graph export resolves for an untouched photo with no look, plus `overrides`. */
function resolvedGraph(
  overrides: Partial<ExportColorGraphInput> = {},
): SupportedExportColorGraphDescriptor {
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,

    intensity: 1,
    look: null,
    ...overrides,
  })
  if (!graph.supported) throw new Error(graph.message)
  return graph
}

const noLutGraph = resolvedGraph()

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

function linearToSrgb(linear: number) {
  const clamped = Math.max(0, linear)
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

function toSrgbByte(linear: number) {
  return Math.round(clamp01(linearToSrgb(linear)) * 255)
}

/** A 2-point LUT whose output at each lattice corner is `corner(r, g, b)`. */
function makeLut(
  corner: (red: number, green: number, blue: number) => readonly number[],
) {
  const lut = new Float32Array(2 * 2 * 2 * 3)
  for (let blue = 0; blue < 2; blue += 1) {
    for (let green = 0; green < 2; green += 1) {
      for (let red = 0; red < 2; red += 1) {
        lut.set(corner(red, green, blue), ((blue * 2 + green) * 2 + red) * 3)
      }
    }
  }
  return lut
}

const makeRedRampLut = () => makeLut((red) => [red, red, red])
const makeIdentityLut = () => makeLut((red, green, blue) => [red, green, blue])

/**
 * The resolved scene steps followed by a LUT stage written here, so a test
 * can pick any transfer, range, domain and output matrix, including ones no
 * catalog contract resolves to. Linear ProPhoto in and out by default.
 */
function makeLinearLutGraph({
  data,
  scene = {},
  domainMin = [0, 0, 0],
  domainMax = [1, 1, 1],
  inputTransfer = 'linear',
  outputTransfer = 'linear',
  range = 'full',
  role = 'scene-creative',
  intensity = 1,
  outputMatrix = mat3Identity(),
}: {
  data: Float32Array
  scene?: Partial<ExportColorGraphInput>
  domainMin?: [number, number, number]
  domainMax?: [number, number, number]
  inputTransfer?: TransferFunctionId
  outputTransfer?: TransferFunctionId
  range?: 'full' | 'legal'
  role?: LUTRole
  intensity?: number
  outputMatrix?: Mat3
}): SupportedExportColorGraphDescriptor {
  const sceneSteps = structuredClone(resolvedGraph(scene).steps.slice(0, -1))
  return {
    supported: true,
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    lookContract: {
      role,
      input: { gamut: 'prophoto-rgb', transfer: inputTransfer, range },
      output: { gamut: 'srgb-rec709', transfer: outputTransfer, range },
    },
    steps: [
      ...sceneSteps,
      {
        kind: 'gamut-to-lut-input',
        matrix: mat3Identity(),
        gamut: 'prophoto-rgb',
      },
      { kind: 'encode-lut-transfer', transfer: inputTransfer, range },
      { kind: 'lut3d', size: 2, data, domainMin, domainMax },
      {
        kind: 'lut-output-to-srgb',
        matrix: outputMatrix,
        transfer: outputTransfer,
        range,
        role,
        intensity,
      },
      { kind: 'output-srgb' },
    ],
  }
}

/** One pixel of `value` on every channel through `graph`, as RGB8. */
function processGray(
  graph: SupportedExportColorGraphDescriptor,
  value: number,
) {
  return createRowBandProcessor({ width: 1, rowBandRows: 1, graph })
    .processUint16Rows(new Uint16Array([value, value, value]), 1)
    .slice()
}

function makePrecisionProbeGraph(domainMin: number, domainMax: number) {
  return makeLinearLutGraph({
    data: makeRedRampLut(),
    domainMin: [domainMin, 0, 0],
    domainMax: [domainMax, 1, 1],
  })
}

describe('createRowBandProcessor', () => {
  it('exposes the clamped signal that RGB8 rounds for float and uint16 row bands', () => {
    const settings = { width: 5, rowBandRows: 2, graph: noLutGraph }
    const continuous = createRowBandProcessor({
      ...settings,
      output: 'srgb-f64',
    })
    const rgb8 = createRowBandProcessor(settings)
    const linear = Float32Array.from([
      -1, 0, 0.001, 0.009, 0.012, 0.13, 0.18, 0.41, 0.7, 0.99, 1, 2, 4, 4, 4,
    ])
    const signal = continuous.processFloatRows(linear, 1)
    expect(signal).toBeInstanceOf(Float64Array)
    expect(signal.every((value) => value >= 0 && value <= 1)).toBe(true)
    expect(signal.some((value) => !Number.isInteger(value * 255))).toBe(true)
    expect(Uint8Array.from(signal, (value) => Math.round(value * 255))).toEqual(
      rgb8.processFloatRows(linear, 1),
    )
    const codes = Uint16Array.from(linear, (value) =>
      Math.round(clamp01(value) * 65535),
    )
    const fromCodes = continuous.processUint16Rows(codes, 1)
    expect(fromCodes.buffer).toBe(signal.buffer)
    expect(
      Uint8Array.from(fromCodes, (value) => Math.round(value * 255)),
    ).toEqual(rgb8.processUint16Rows(codes, 1))
  })

  it('rounds the clamped signal to RGB8 at every code, black through past white', () => {
    // Grays every 128 float32 steps from below the first code to twice
    // white, so each code boundary has inputs on both sides of it, plus
    // values outside the curve.
    const step = new Float32Array(1)
    const stepBits = new Uint32Array(step.buffer)
    step[0] = 2 ** -16
    const first = stepBits[0]
    step[0] = 2
    const ramp = Math.ceil((stepBits[0] - first) / 128)
    const linear = new Float32Array((ramp + 6) * 3)
    for (let pixel = 0; pixel < ramp; pixel += 1) {
      stepBits[0] = first + pixel * 128
      linear.fill(step[0], pixel * 3, pixel * 3 + 3)
    }
    linear.set(
      [-1, -0, 0, Number.NaN, Infinity, 1e30].flatMap((v) => [v, v, v]),
      ramp * 3,
    )
    const settings = { width: ramp + 6, rowBandRows: 1, graph: noLutGraph }
    const expected = Uint8Array.from(
      createRowBandProcessor({
        ...settings,
        output: 'srgb-f64',
      }).processFloatRows(linear, 1),
      (value) => Math.round(value * 255),
    )
    const rgb8 = createRowBandProcessor(settings).processFloatRows(linear, 1)
    const mismatch = expected.findIndex((code, index) => code !== rgb8[index])
    expect(mismatch, `input ${linear[mismatch]}`).toBe(-1)
  })

  it('changes no-lut output when user exposure changes', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: resolvedGraph({ userExposureEv: 1 }),
    })
    const rows = processor.processFloatRows(
      new Float32Array([0.1, 0.1, 0.1]),
      1,
    )

    expect(rows[0]).toBeGreaterThan(toSrgbByte(0.1))
  })

  it('keeps neutral tone output equal to the pre-tone no-lut reference', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: noLutGraph,
    })
    const rows = processor.processFloatRows(
      new Float32Array([0.18, 0.18, 0.18]),
      1,
    )

    expect(rows).toEqual(
      new Uint8Array([toSrgbByte(0.18), toSrgbByte(0.18), toSrgbByte(0.18)]),
    )
  })

  it('applies color balance before tone in no-lut export', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: resolvedGraph({ userTemperature: 100 }),
    })

    const rows = processor.processFloatRows(
      new Float32Array([0.18, 0.18, 0.18]),
      1,
    )

    expect(rows[0]).toBeGreaterThan(rows[2])
  })

  it('applies user contrast before LUT input sampling', () => {
    const domainMin = 0.4
    const domainMax = 0.8
    const sourceLinear = 0.36
    const graph = makePrecisionProbeGraph(domainMin, domainMax)
    const contrastStep = graph.steps.find(
      (step) => step.kind === 'user-contrast',
    )
    if (!contrastStep || contrastStep.kind !== 'user-contrast') {
      throw new Error('Missing contrast step')
    }
    contrastStep.amount = 100
    contrastStep.factor = Math.SQRT2

    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph,
    })
    const rows = processor.processFloatRows(
      new Float32Array([sourceLinear, sourceLinear, sourceLinear]),
      1,
    )
    const tonedLinear =
      contrastStep.pivot *
      Math.pow(sourceLinear / contrastStep.pivot, contrastStep.factor)
    const normalizedTonedInput = clamp01(
      (tonedLinear - domainMin) / (domainMax - domainMin),
    )
    const normalizedUntonedInput = clamp01(
      (sourceLinear - domainMin) / (domainMax - domainMin),
    )

    expect(normalizedUntonedInput).toBe(0)
    expect(rows).toEqual(
      new Uint8Array([
        toSrgbByte(normalizedTonedInput),
        toSrgbByte(normalizedTonedInput),
        toSrgbByte(normalizedTonedInput),
      ]),
    )
    expect(rows[0]).not.toBe(0)
  })

  it('applies regional tone before LUT input sampling', () => {
    const domainMin = 0.6
    const domainMax = 1.1
    const sourceLinear = 0.72
    const graph = makePrecisionProbeGraph(domainMin, domainMax)
    const regionalStep = graph.steps.find(
      (step) => step.kind === 'user-regional-tone',
    )
    if (!regionalStep || regionalStep.kind !== 'user-regional-tone') {
      throw new Error('Missing regional tone step')
    }
    regionalStep.highlights = 100
    regionalStep.whites = 50

    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph,
    })
    const rows = processor.processFloatRows(
      new Float32Array([sourceLinear, sourceLinear, sourceLinear]),
      1,
    )
    const normalizedUntonedInput = clamp01(
      (sourceLinear - domainMin) / (domainMax - domainMin),
    )

    expect(rows[0]).toBeGreaterThan(toSrgbByte(normalizedUntonedInput))
  })

  it('keeps Uint16 rows in Float32 until LUT sampling and final RGB8 quantization', () => {
    const sourceValue = 32768
    const sourceLinear = Math.fround(sourceValue / 65535)
    const domainMin = 0.5
    const domainMax = 0.50002
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: makePrecisionProbeGraph(domainMin, domainMax),
    })
    const rows = processor.processUint16Rows(
      new Uint16Array([sourceValue, 0, 0]),
      1,
    )
    const normalizedLutInput = clamp01(
      (sourceLinear - domainMin) / (domainMax - domainMin),
    )
    const byteQuantizedLinear = Math.round(sourceLinear * 255) / 255
    const byteQuantizedLutInput = clamp01(
      (byteQuantizedLinear - domainMin) / (domainMax - domainMin),
    )

    expect(rows).toEqual(
      new Uint8Array([
        toSrgbByte(normalizedLutInput),
        toSrgbByte(normalizedLutInput),
        toSrgbByte(normalizedLutInput),
      ]),
    )
    expect(rows[0]).not.toBe(toSrgbByte(byteQuantizedLutInput))
  })

  it('preserves highlight chroma when LUT input exceeds the declared domain', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: makeLinearLutGraph({ data: makeIdentityLut() }),
    })

    const rows = processor.processFloatRows(
      new Float32Array([1.6, 1.2, 0.8]),
      1,
    )

    expect(rows[0]).toBe(toSrgbByte(1))
    expect(rows[1]).toBe(toSrgbByte(0.75))
    expect(rows[2]).toBe(toSrgbByte(0.5))
    expect(rows[0]).toBeGreaterThan(rows[1])
    expect(rows[1]).toBeGreaterThan(rows[2])
  })

  it('reuses the RGB8 scratch buffer and returns only the requested row slice', () => {
    const processor = createRowBandProcessor({
      width: 2,
      rowBandRows: 3,
      graph: noLutGraph,
    })
    const first = processor.processFloatRows(
      new Float32Array(2 * 3 * 3).fill(0.25),
      3,
    )
    const second = processor.processFloatRows(
      new Float32Array(2 * 2 * 3).fill(0.5),
      2,
    )
    const third = processor.processUint16Rows(
      new Uint16Array(2 * 1 * 3).fill(32768),
      1,
    )

    expect(processor.rowBandRows).toBe(3)
    expect(processor.reusesOutputBuffer).toBe(true)
    expect(first).toHaveLength(18)
    expect(second).toHaveLength(12)
    expect(third).toHaveLength(6)
    expect(second.byteOffset).toBe(0)
    expect(third.byteOffset).toBe(0)
    expect(second.buffer).toBe(first.buffer)
    expect(third.buffer).toBe(first.buffer)
  })

  it.each([0, -1, 1.5, Number.NaN, Infinity])(
    'rejects invalid width %s',
    (width) => {
      expect(() =>
        createRowBandProcessor({
          width,
          rowBandRows: 1,
          graph: noLutGraph,
        }),
      ).toThrow('ROW_BAND_PROCESSOR_INVALID_WIDTH')
    },
  )

  it.each([0, -1, 1.5, Number.NaN, Infinity])(
    'rejects invalid row band size %s',
    (rowBandRows) => {
      expect(() =>
        createRowBandProcessor({
          width: 1,
          rowBandRows,
          graph: noLutGraph,
        }),
      ).toThrow('ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS')
    },
  )

  it.each([0, -1, 1.5, Number.NaN, Infinity, 3])(
    'rejects invalid row count %s',
    (rowCount) => {
      const processor = createRowBandProcessor({
        width: 1,
        rowBandRows: 2,
        graph: noLutGraph,
      })

      expect(() =>
        processor.processFloatRows(new Float32Array(3), rowCount),
      ).toThrow('ROW_BAND_PROCESSOR_INVALID_ROW_COUNT')
      expect(() =>
        processor.processUint16Rows(new Uint16Array(3), rowCount),
      ).toThrow('ROW_BAND_PROCESSOR_INVALID_ROW_COUNT')
    },
  )

  it('rejects source lengths that do not match width and row count', () => {
    const processor = createRowBandProcessor({
      width: 2,
      rowBandRows: 2,
      graph: noLutGraph,
    })

    expect(() =>
      processor.processFloatRows(new Float32Array(2 * 1 * 3 - 1), 1),
    ).toThrow('ROW_BAND_PROCESSOR_INVALID_SOURCE_LENGTH')
    expect(() =>
      processor.processFloatRows(new Float32Array(2 * 1 * 3 + 1), 1),
    ).toThrow('ROW_BAND_PROCESSOR_INVALID_SOURCE_LENGTH')
    expect(() =>
      processor.processUint16Rows(new Uint16Array(2 * 2 * 3), 1),
    ).toThrow('ROW_BAND_PROCESSOR_INVALID_SOURCE_LENGTH')

    expect(
      processor.processUint16Rows(new Uint16Array(2 * 1 * 3), 1),
    ).toHaveLength(6)
  })

  it('does not depend on method receiver binding', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: noLutGraph,
    })
    const { processUint16Rows } = processor

    expect(
      processUint16Rows(new Uint16Array([4000, 5000, 6000]), 1),
    ).toHaveLength(3)
  })

  it('treats a neutral selective-color step as identity at the row-band level', () => {
    // Synthetic linear-ProPhoto row that exercises every channel at multiple
    // chroma levels. After a graph with neutral selective color, the pipeline
    // (no LUT, no tone shift) must round-trip back to the same sRGB bytes a
    // neutral-tone-only graph would produce.
    const pixelCount = 16
    const linear = new Float32Array(pixelCount * 3)
    for (let i = 0; i < pixelCount; i += 1) {
      const t = i / (pixelCount - 1)
      linear[i * 3 + 0] = 0.1 + 0.6 * t
      linear[i * 3 + 1] = 0.5 - 0.4 * t
      linear[i * 3 + 2] = 0.3 + 0.2 * t
    }

    const withSelective = createRowBandProcessor({
      width: pixelCount,
      rowBandRows: 1,
      graph: noLutGraph,
    })

    const bytesWithSelective = withSelective.processFloatRows(linear, 1)

    // Independently re-derive the expected sRGB bytes from the ProPhoto->sRGB
    // matrix + sRGB transfer — the only operations the pipeline should run
    // for an all-neutral graph. This bypasses the OKLab roundtrip entirely;
    // a regression that removes the neutral bypass and applies signedCbrt +
    // matrix multiplies on neutral input would introduce F32 ULP drift that
    // can flip 8-bit byte boundaries, surfacing as a test failure here
    // rather than as a silent preview/export parity break.
    const M_PROPHOTO_TO_SRGB = getGamutMatrix('prophoto-rgb', 'srgb-rec709')
    const expected = new Uint8Array(pixelCount * 3)
    for (let p = 0; p < pixelCount; p += 1) {
      const r = linear[p * 3 + 0]
      const g = linear[p * 3 + 1]
      const b = linear[p * 3 + 2]
      const sR =
        M_PROPHOTO_TO_SRGB[0] * r +
        M_PROPHOTO_TO_SRGB[1] * g +
        M_PROPHOTO_TO_SRGB[2] * b
      const sG =
        M_PROPHOTO_TO_SRGB[3] * r +
        M_PROPHOTO_TO_SRGB[4] * g +
        M_PROPHOTO_TO_SRGB[5] * b
      const sB =
        M_PROPHOTO_TO_SRGB[6] * r +
        M_PROPHOTO_TO_SRGB[7] * g +
        M_PROPHOTO_TO_SRGB[8] * b
      expected[p * 3 + 0] = toSrgbByte(sR)
      expected[p * 3 + 1] = toSrgbByte(sG)
      expected[p * 3 + 2] = toSrgbByte(sB)
    }

    expect(Array.from(bytesWithSelective)).toEqual(Array.from(expected))

    // Determinism: a fresh processor on the SAME neutral graph returns the
    // same bytes — guards against any per-instance state (pooled buffers,
    // last-baked references) accidentally biasing the first run.
    const second = createRowBandProcessor({
      width: pixelCount,
      rowBandRows: 1,
      graph: noLutGraph,
    })
    const bytesSecond = second.processFloatRows(linear, 1)
    expect(Array.from(bytesSecond)).toEqual(Array.from(expected))
  })

  it('applies red.hue = +50 as an OKLCh hue shift on the pinned skin patch row', () => {
    // Match the T5 skin_attenuation_under_red contract at the row-band level:
    // 4 pixels of the pinned OKLab skin patch -> hue shift = 0.5 * w_red * Δ_max.
    const PINNED_SKIN_LAB = new Float32Array([0.7, 0.072, 0.072])
    const skinLinear = new Float32Array(3)
    oklabToLinearProPhoto(PINNED_SKIN_LAB, skinLinear)

    const pixelCount = 4
    const linear = new Float32Array(pixelCount * 3)
    for (let i = 0; i < pixelCount; i += 1) {
      linear[i * 3 + 0] = skinLinear[0]
      linear[i * 3 + 1] = skinLinear[1]
      linear[i * 3 + 2] = skinLinear[2]
    }

    // Graph where only the selective-color step differs from neutral.
    const redShiftBands = {
      ...NEUTRAL_SELECTIVE_COLOR,
      red: { hue: 50, saturation: 0, lightness: 0 },
    }
    const graph = resolvedGraph({ selectiveColor: redShiftBands })

    // Bake the LUT outside the processor so we can derive the expected hue
    // shift by lifting the apply-row algebra to the selective-color step
    // alone (the rest of the graph is identity for this neutral row).
    const { prepared } = resolveSelectiveColorParams({
      selectiveColor: redShiftBands,
    })

    // Sample the LUT at the skin patch hue (~45°) the same way the apply
    // does (linear lerp between buckets) — this is what w_red(45°) maps to
    // after partition-of-unity smoothstep.
    const labIn = new Float32Array(3)
    linearProPhotoToOklab(skinLinear, labIn)
    const hRad = Math.atan2(labIn[2], labIn[1])
    const TWO_PI = Math.PI * 2
    const hNormRaw = hRad / TWO_PI + 1
    const hNorm = hNormRaw - Math.floor(hNormRaw)
    const LUT_SIZE = 256
    const x = hNorm * LUT_SIZE
    const i0f = Math.floor(x)
    const t = x - i0f
    const i0 = i0f % LUT_SIZE
    const i1 = (i0 + 1) % LUT_SIZE
    const hueShiftLut =
      (1 - t) * prepared.buffer[4 * i0 + 0] + t * prepared.buffer[4 * i1 + 0]

    // Apply the same chroma-clamp strength the row apply uses for the skin
    // patch's chroma magnitude.
    const C = Math.sqrt(labIn[1] * labIn[1] + labIn[2] * labIn[2])
    const denom = CHROMA_CLAMP_HIGH - CHROMA_CLAMP_LOW
    let strength = 1
    if (denom > 0) {
      const u = (C - CHROMA_CLAMP_LOW) / denom
      const uc = Math.min(1, Math.max(0, u))
      strength = uc * uc * (3 - 2 * uc)
    }
    const expectedDelta = strength * hueShiftLut

    // Sanity: the algebra above matches the T5 macro form for the canonical
    // skin patch (delta ≈ 0.5 * w_red(45°) * Δ_max, with w_red ≈ 1 - smoothstep
    // of the red-orange bracket fraction). We're only relying on the LUT
    // sample being internally consistent.
    expect(expectedDelta).toBeGreaterThan(0)
    expect(expectedDelta).toBeLessThanOrEqual(HUE_MAX_DELTA_RAD)

    // Apply the row through the processor, then read the linear-ProPhoto
    // values BEFORE the output matrix by attaching a probe path. Since the
    // row-band processor only emits sRGB bytes, we instead verify by
    // comparing against a processor on the same graph with the LUT input
    // replaced by an oracle: feed the same skin patch through one row, then
    // through a graph identical except neutral selective-color, and assert
    // the two outputs differ in the predicted hue direction.
    const processor = createRowBandProcessor({
      width: pixelCount,
      rowBandRows: 1,
      graph,
    })
    const neutralProcessor = createRowBandProcessor({
      width: pixelCount,
      rowBandRows: 1,
      graph: noLutGraph,
    })

    const out = processor.processFloatRows(linear, 1)
    const outNeutral = neutralProcessor.processFloatRows(linear, 1)

    // For a +hue red shift on a skin patch (~45°), R should drop slightly and
    // G should rise slightly (hue rotating toward yellow/orange). All four
    // pixels are identical so we only need to check pixel 0.
    expect(out[0]).not.toEqual(outNeutral[0])
    expect(out[0]).toBeLessThan(outNeutral[0])
    expect(out[1]).toBeGreaterThanOrEqual(outNeutral[1])
  })

  it('preserves signed linear scene LUT input until declared domain sampling', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: makeLinearLutGraph({
        data: makeRedRampLut(),
        domainMin: [-1, 0, 0],
        domainMax: [1, 1, 1],
      }),
    })

    const rows = processor.processFloatRows(new Float32Array([-0.5, 0, 0]), 1)

    expect(rows).toEqual(
      new Uint8Array([toSrgbByte(0.25), toSrgbByte(0.25), toSrgbByte(0.25)]),
    )
    expect(rows[0]).toBeLessThan(toSrgbByte(0.5))
  })

  it('preserves signed LUT output until the output gamut matrix is applied', () => {
    const processor = createRowBandProcessor({
      width: 1,
      rowBandRows: 1,
      graph: makeLinearLutGraph({
        data: makeLut(() => [-0.25, 0, 0]),
        outputMatrix: new Float32Array([-1, 0, 0, 0, 1, 0, 0, 0, 1]),
      }),
    })

    const rows = processor.processFloatRows(new Float32Array([0.5, 0, 0]), 1)

    expect(rows).toEqual(new Uint8Array([toSrgbByte(0.25), 0, 0]))
  })

  it('applies the RAW render exposure before the final sRGB encode', () => {
    const rows = processGray(
      resolvedGraph({
        rawRenderExposure: { ev: 1, multiplier: 2, source: 'image-statistics' },
      }),
      16384,
    )

    expect(rows[0]).toBe(toSrgbByte((16384 / 65535) * 2))
    expect(rows[0]).not.toBe(toSrgbByte(16384 / 65535))
  })

  it('applies the RAW render exposure before scene LUT input and base mixing', () => {
    const intensity = 0.5
    const rows = processGray(
      makeLinearLutGraph({
        data: makeRedRampLut(),
        scene: {
          rawRenderExposure: {
            ev: 1,
            multiplier: 2,
            source: 'image-statistics',
          },
        },
        domainMax: [0.5, 0.5, 0.5],
        intensity,
      }),
      16384,
    )

    const unexposed = 16384 / 65535
    const exposed = unexposed * 2
    expect(rows[0]).toBe(toSrgbByte(exposed + (1 - exposed) * intensity))
    // Neither the LUT input nor the base it mixes with skips the exposure.
    expect(rows[0]).not.toBe(toSrgbByte(exposed + (0.5 - exposed) * intensity))
    expect(rows[0]).not.toBe(
      toSrgbByte(unexposed + (1 - unexposed) * intensity),
    )
  })

  it('decodes a BT.709 LUT output before the final sRGB encode', () => {
    const bt709EncodedGray = 0.4090077
    const rows = processGray(
      makeLinearLutGraph({
        data: makeLut(() => [
          bt709EncodedGray,
          bt709EncodedGray,
          bt709EncodedGray,
        ]),
        inputTransfer: 'v-log',
        outputTransfer: 'bt709',
        role: 'combined-look-output',
      }),
      32768,
    )

    const bt709Linear = Math.pow((bt709EncodedGray + 0.099) / 1.099, 1 / 0.45)
    const expected = toSrgbByte(bt709Linear)
    expect(Array.from(rows)).toEqual([expected, expected, expected])
    expect(rows[0]).not.toBe(Math.round(bt709EncodedGray * 255))
  })

  it('samples a legal-range scene LUT over its domain and mixes at the strength', () => {
    const legalScale = (940 - 64) / 1023
    const legalOffset = 64 / 1023
    const domainMin = 0.25
    const domainMax = 0.75
    const intensity = 0.25
    const rows = processGray(
      makeLinearLutGraph({
        data: makeRedRampLut(),
        domainMin: [domainMin, domainMin, domainMin],
        domainMax: [domainMax, domainMax, domainMax],
        inputTransfer: 'gamma24',
        outputTransfer: 'gamma24',
        range: 'legal',
        intensity,
      }),
      32768,
    )

    const base = 32768 / 65535
    const encoded = clamp01(Math.pow(base, 1 / 2.4)) * legalScale + legalOffset
    const normalized = clamp01((encoded - domainMin) / (domainMax - domainMin))
    const lutOutput = Math.max(
      Math.pow((normalized - legalOffset) / legalScale, 2.4),
      0,
    )
    expect(rows[0]).toBe(toSrgbByte(base + (lutOutput - base) * intensity))
    expect(rows[0]).not.toBe(toSrgbByte(base))
  })
})

describe('the look input', () => {
  const recipe = createRecipeLook({ controlPoints: [] })
  if (!recipe.ok) throw new Error(recipe.issues[0].message)
  const edits = { userExposureEv: 0.7, userContrast: 20, saturation: 15 }

  /** What the plain graph outputs for the same scene and edits, unrounded. */
  function plainOutput(scene: Float32Array) {
    const processor = createRowBandProcessor({
      width: scene.length / 3,
      rowBandRows: 1,
      graph: resolvedGraph(edits),
      output: 'srgb-f64',
    })
    return Array.from(processor.processFloatRows(scene, 1))
  }

  it("is the edited scene's display picture while it stays in range, as a display look reads it", () => {
    const scene = new Float32Array([0.02, 0.05, 0.1, 0.18, 0.18, 0.18])
    const input = readLookInput(
      resolvedGraph({ ...edits, look: recipe.look }),
      scene,
    )
    const plain = plainOutput(scene)
    for (const [index, value] of input.entries())
      expect(value).toBeCloseTo(plain[index], 12)
  })

  it('compresses a display picture above white into the table domain by its largest channel, where the plain picture clips', () => {
    const scene = new Float32Array([0.9, 0.5, 0.2])
    const input = Array.from(
      readLookInput(resolvedGraph({ ...edits, look: recipe.look }), scene),
    )
    const plain = plainOutput(scene)
    // Red is above white: the plain picture clips it alone; the look's input
    // divides every channel by it, keeping their ratios.
    expect(plain[0]).toBe(1)
    expect(input[0]).toBe(1)
    expect(input[1]).toBeLessThan(plain[1])
    expect(input[2]).toBeLessThan(plain[2])
    expect(input[1] / input[2]).toBeCloseTo(plain[1] / plain[2], 12)
  })

  it('needs a look to read', () => {
    expect(() => readLookInput(noLutGraph, new Float32Array(3))).toThrow(
      'LOOK_INPUT_NO_LOOK',
    )
  })
})
