import type {
  ExportColorGraphStep,
  SupportedExportColorGraphDescriptor,
} from './color-graph'
import {
  EXPORT_HDR_LUT_STEP_KINDS,
  EXPORT_LUT_STEP_KINDS,
  EXPORT_PLAIN_STEP_KINDS,
} from './color-graph'
import { encodeHdrGainMapRows, resolveHdrGainMapSupport } from './hdr-gain-map'
import {
  createHdrDisplayLightDecoder,
  HDR_TO_SDR_TONE_MAP,
  toneMapHdrToSdr,
} from './hdr-output'
import type { HdrPreviewView } from './hdr-preview'
import { encodeHdrPreviewRows } from './hdr-preview'
import {
  HDR_NOMINAL_PEAK_NITS,
  HDR_REFERENCE_WHITE_NITS,
  HLG_SYSTEM_GAMMA,
} from './hdr-reference'
import { isHdrTransfer } from './log-encoding'
import { writeBaseDisplayLinear } from './look'
import { compressLutInputToDomain } from './lut-domain'
import { clamp01, mix, roundNonNegative, sampleLutTrilinear } from './lut3d'
import { getGamutMatrix } from './matrix'
import { getTransferFunction } from './registry'
import { applyUserSaturationRow } from './saturation'
import {
  applySelectiveColorRow,
  isSelectiveColorNeutral,
  resolveSelectiveColorParams,
} from './selective-color'
import {
  contrastScaleFromLuminance,
  hasRegionalTone,
  regionalToneScaleFromLuminance,
} from './tone'

const CHANNELS_PER_PIXEL = 3
const UINT16_MAX = 65535

function clampMin0(value: number) {
  return value < 0 ? 0 : value
}

function linearToSrgb(linear: number) {
  const clamped = clampMin0(linear)
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

/** The RGB8 code of linear display light. */
function srgbCode(linear: number) {
  return Math.round(255 * clamp01(linearToSrgb(linear)))
}

type SrgbCoder = (linear: number) => number

let srgbCoder: SrgbCoder | undefined

/** `srgbCode`, from a table when this engine's arithmetic allows one. */
function resolveSrgbCoder(): SrgbCoder {
  srgbCoder ??= buildSrgbCodeTable() ?? srgbCode
  return srgbCoder
}

const SRGB_CODE_BUCKETS = 4096
const SRGB_CODE_CHECKED_NEIGHBORS = 64

/**
 * Looks `srgbCode` up from the least input of each code. The code never
 * falls as its input rises: the sRGB curve rises, and `Math.pow` stays within
 * an ulp of it, so its rounding can only reorder inputs a few ulps apart.
 * Bisection with `srgbCode` itself finds each least input, and the table is
 * kept only if the 64 inputs on either side of every one of them fall on its
 * side; farther out the curve has risen past what the rounding can undo.
 */
function buildSrgbCodeTable(): SrgbCoder | null {
  if (srgbCode(0) !== 0 || srgbCode(1) !== 255) return null
  // leastInput[code] is the least input whose code is at least `code`.
  const leastInput = new Float64Array(257)
  leastInput[256] = Infinity
  for (let code = 1; code <= 255; code++) {
    let below = leastInput[code - 1]
    let atOrAbove = 1
    if (srgbCode(below) >= code) atOrAbove = below
    for (;;) {
      const middle = below + (atOrAbove - below) / 2
      if (middle === below || middle === atOrAbove) break
      if (srgbCode(middle) >= code) atOrAbove = middle
      else below = middle
    }
    leastInput[code] = atOrAbove
  }

  const bits = new Float64Array(1)
  const word = new BigUint64Array(bits.buffer)
  for (let code = 1; code <= 255; code++) {
    bits[0] = leastInput[code]
    for (let step = 0; step <= SRGB_CODE_CHECKED_NEIGHBORS; step++) {
      if (srgbCode(bits[0]) < code) return null
      word[0] += 1n
    }
    bits[0] = leastInput[code]
    for (let step = 0; step < SRGB_CODE_CHECKED_NEIGHBORS; step++) {
      word[0] -= 1n
      if (srgbCode(bits[0]) >= code) return null
    }
  }

  const bucketCode = new Uint8Array(SRGB_CODE_BUCKETS)
  for (let bucket = 0, code = 0; bucket < SRGB_CODE_BUCKETS; bucket++) {
    while (bucket / SRGB_CODE_BUCKETS >= leastInput[code + 1]) code++
    bucketCode[bucket] = code
  }
  return (linear) => {
    if (!(linear > 0)) return 0
    if (linear >= 1) return 255
    let code = bucketCode[(linear * SRGB_CODE_BUCKETS) | 0]
    while (linear >= leastInput[code + 1]) code++
    return code
  }
}

const LEGAL_RANGE_SCALE = (940 - 64) / 1023
const LEGAL_RANGE_OFFSET = 64 / 1023
const LEGAL_RANGE_INV_SCALE = 1023 / (940 - 64)
const SRGB_TO_PROPHOTO_MATRIX = getGamutMatrix('srgb-rec709', 'prophoto-rgb')

function applySignalRangeForLutInput(value: number, isLegalRange: boolean) {
  if (!isLegalRange) return value
  return value * LEGAL_RANGE_SCALE + LEGAL_RANGE_OFFSET
}

function removeSignalRangeFromLutOutput(value: number, isLegalRange: boolean) {
  if (!isLegalRange) return value
  return (value - LEGAL_RANGE_OFFSET) * LEGAL_RANGE_INV_SCALE
}

function normalizeLutSample(
  value: number,
  domainMin: number,
  inverseDomainSpan: number,
) {
  if (inverseDomainSpan === 0) return 0
  return clamp01((value - domainMin) * inverseDomainSpan)
}

type StepOfKind<Kind> = Extract<ExportColorGraphStep, { kind: Kind }>

/** A step list narrowed to exactly `Kinds`, in order. */
type StepsOfKinds<Kinds extends readonly ExportColorGraphStep['kind'][]> = {
  -readonly [Index in keyof Kinds]: StepOfKind<Kinds[Index]>
}

type PlainSteps = StepsOfKinds<typeof EXPORT_PLAIN_STEP_KINDS>
type LutSteps = StepsOfKinds<typeof EXPORT_LUT_STEP_KINDS>
type HdrLutSteps = StepsOfKinds<typeof EXPORT_HDR_LUT_STEP_KINDS>

function hasStepKinds<Kinds extends readonly ExportColorGraphStep['kind'][]>(
  steps: readonly ExportColorGraphStep[],
  kinds: Kinds,
): steps is StepsOfKinds<Kinds> {
  return (
    steps.length === kinds.length &&
    steps.every((step, index) => step.kind === kinds[index])
  )
}

function getRawRenderExposureMultiplier(
  step: StepOfKind<'raw-render-exposure'>,
) {
  return Number.isFinite(step.multiplier) ? step.multiplier : 1
}

function getUserColorBalanceGain(
  step: StepOfKind<'user-color-balance'>,
): readonly [number, number, number] {
  return [
    Number.isFinite(step.gain[0]) ? step.gain[0] : 1,
    Number.isFinite(step.gain[1]) ? step.gain[1] : 1,
    Number.isFinite(step.gain[2]) ? step.gain[2] : 1,
  ]
}

function getUserExposureMultiplier(step: StepOfKind<'user-exposure'>) {
  return Number.isFinite(step.multiplier) ? step.multiplier : 1
}

type MutableRgb = [number, number, number]

/**
 * The channels (256 pixels) the color stage renders through its scratch rows
 * at once: each pass over a block stays small enough to compile without
 * boxing its numbers.
 */
const BLOCK_LENGTH = 256 * CHANNELS_PER_PIXEL

/** Applies a step in place to the first `length` values of `sceneScratch`. */
type SceneScratchStep = (sceneScratch: Float32Array, length: number) => void

function compileSelectiveColor(
  step: StepOfKind<'user-selective-color'>,
): SceneScratchStep {
  // Neutral bands are identity, but the OKLab round trip inside
  // applySelectiveColorRow drifts about 1 ULP in linear ProPhoto, which can
  // flip a downstream sRGB byte at a tightly clamped LUT domain. Skip them.
  if (isSelectiveColorNeutral(step.bands)) return () => {}
  const { prepared } = resolveSelectiveColorParams({
    selectiveColor: step.bands,
  })
  return (sceneScratch, length) => {
    const view = sceneScratch.subarray(0, length)
    applySelectiveColorRow(
      view,
      view,
      prepared,
      step.chromaClampLow,
      step.chromaClampHigh,
    )
  }
}

/**
 * The RAW render exposure, color balance, exposure, contrast and regional
 * tone, from the linear input to `sceneScratch`. Each pixel stays in double
 * precision until it is stored.
 */
function compileToneStage(
  steps: PlainSteps | LutSteps | HdrLutSteps,
): (linear: Float32Array, sceneScratch: Float32Array) => void {
  const rawRenderExposureMultiplier = getRawRenderExposureMultiplier(steps[1])
  const [gainR, gainG, gainB] = getUserColorBalanceGain(steps[2])
  const exposureMultiplier = getUserExposureMultiplier(steps[3])
  const contrastStep = steps[4]
  const regionalToneStep = steps[5]
  const contrast = contrastStep.amount !== 0
  const regionalTone = hasRegionalTone(regionalToneStep)
  if (
    rawRenderExposureMultiplier === 1 &&
    exposureMultiplier === 1 &&
    gainR === 1 &&
    gainG === 1 &&
    gainB === 1 &&
    !contrast &&
    !regionalTone
  ) {
    return (linear, sceneScratch) => sceneScratch.set(linear)
  }

  const { factor, pivot } = contrastStep
  const [contrastWeightR, contrastWeightG, contrastWeightB] =
    contrastStep.luminanceCoefficients
  const [regionalWeightR, regionalWeightG, regionalWeightB] =
    regionalToneStep.luminanceCoefficients

  return (linear, sceneScratch) => {
    const length = linear.length
    for (let index = 0; index < length; index += 3) {
      let r =
        (linear[index] ?? 0) *
        rawRenderExposureMultiplier *
        gainR *
        exposureMultiplier
      let g =
        (linear[index + 1] ?? 0) *
        rawRenderExposureMultiplier *
        gainG *
        exposureMultiplier
      let b =
        (linear[index + 2] ?? 0) *
        rawRenderExposureMultiplier *
        gainB *
        exposureMultiplier
      if (contrast) {
        const positiveR = Math.max(r, 0)
        const positiveG = Math.max(g, 0)
        const positiveB = Math.max(b, 0)
        const scale = contrastScaleFromLuminance(
          contrastWeightR * positiveR +
            contrastWeightG * positiveG +
            contrastWeightB * positiveB,
          factor,
          pivot,
        )
        r = positiveR * scale
        g = positiveG * scale
        b = positiveB * scale
      }
      if (regionalTone) {
        const positiveR = Math.max(r, 0)
        const positiveG = Math.max(g, 0)
        const positiveB = Math.max(b, 0)
        const scale = regionalToneScaleFromLuminance(
          regionalWeightR * positiveR +
            regionalWeightG * positiveG +
            regionalWeightB * positiveB,
          regionalToneStep,
        )
        r = positiveR * scale
        g = positiveG * scale
        b = positiveB * scale
      }
      sceneScratch[index] = r
      sceneScratch[index + 1] = g
      sceneScratch[index + 2] = b
    }
  }
}

/**
 * The scene steps both graphs share, from the RAW render exposure through
 * selective color, written to `sceneScratch` in linear ProPhoto.
 */
function compileSceneStage(
  steps: PlainSteps | LutSteps | HdrLutSteps,
): (linear: Float32Array, sceneScratch: Float32Array) => void {
  const applyTone = compileToneStage(steps)
  const { saturation, vibrance } = steps[6]
  const applySelectiveColor = compileSelectiveColor(steps[7])

  return (linear, sceneScratch) => {
    applyTone(linear, sceneScratch)
    applyUserSaturationRow(sceneScratch, linear.length, saturation, vibrance)
    applySelectiveColor(sceneScratch, linear.length)
  }
}

type SdrBand = Uint8Array | Float64Array

/**
 * Writes `length` channels (at most a block) of the graph's SDR output for
 * the scene from `start` to `out` from `offset`.
 */
type RenderSdrBlock = (
  scene: Float32Array,
  start: number,
  length: number,
  out: Float64Array,
  offset: number,
) => void

/**
 * The graph's SDR output: linear display light for the output to encode as
 * sRGB when it `writesDisplayLinear`, and otherwise encoded sRGB, clamped.
 */
type SdrRenderer = {
  renderBlock: RenderSdrBlock
  writesDisplayLinear: boolean
}
type SdrGraphStages = SdrRenderer & {
  prepareScene: ReturnType<typeof compileSceneStage>
}

/** RGB8 quantizes each block of the same signal the float output receives directly. */
function bindSdrOutput(
  { prepareScene, renderBlock, writesDisplayLinear }: SdrGraphStages,
  output: SdrBand,
) {
  if (output instanceof Float64Array) {
    return (linear: Float32Array, scene: Float32Array) => {
      prepareScene(linear, scene)
      for (let start = 0; start < linear.length; start += BLOCK_LENGTH) {
        const end = Math.min(start + BLOCK_LENGTH, linear.length)
        renderBlock(scene, start, end - start, output, start)
        if (!writesDisplayLinear) continue
        for (let index = start; index < end; index += 1) {
          output[index] = clamp01(linearToSrgb(output[index]))
        }
      }
    }
  }
  const block = new Float64Array(BLOCK_LENGTH)
  if (writesDisplayLinear) {
    const toCode = resolveSrgbCoder()
    return (linear: Float32Array, scene: Float32Array) => {
      prepareScene(linear, scene)
      for (let start = 0; start < linear.length; start += BLOCK_LENGTH) {
        const length = Math.min(BLOCK_LENGTH, linear.length - start)
        renderBlock(scene, start, length, block, 0)
        for (let i = 0; i < length; i += 1) output[start + i] = toCode(block[i])
      }
    }
  }
  return (linear: Float32Array, scene: Float32Array) => {
    prepareScene(linear, scene)
    for (let start = 0; start < linear.length; start += BLOCK_LENGTH) {
      const length = Math.min(BLOCK_LENGTH, linear.length - start)
      renderBlock(scene, start, length, block, 0)
      for (let i = 0; i < length; i += 1) {
        output[start + i] = roundNonNegative(255 * block[i])
      }
    }
  }
}

const basePixel: MutableRgb = [0, 0, 0]

/**
 * The SDR display light (linear sRGB, at or above zero) of `length` channels
 * of the scene from `start`, written to `base` from `offset`.
 */
function writeBaseDisplayBlock(
  scene: Float32Array,
  start: number,
  length: number,
  base: Float64Array,
  offset: number,
) {
  for (let i = 0; i < length; i += 3) {
    const index = start + i
    writeBaseDisplayLinear(
      scene[index],
      scene[index + 1],
      scene[index + 2],
      basePixel,
    )
    base[offset + i] = basePixel[0]
    base[offset + i + 1] = basePixel[1]
    base[offset + i + 2] = basePixel[2]
  }
}

const PLAIN_SDR: SdrRenderer = {
  renderBlock: writeBaseDisplayBlock,
  writesDisplayLinear: true,
}

/**
 * Carries a block of the edited scene (linear ProPhoto) and its SDR display
 * light to the look's input: its gamut, transfer and range, compressed into
 * the table's domain and normalized as the table sampler reads it, each
 * channel in [0, 1]. A display look reads the display light; every other
 * role reads the scene in its input gamut. `base` and `coordinates` hold the
 * block from their start.
 */
type LutInputReader = (
  scene: Float32Array,
  start: number,
  length: number,
  base: Float64Array,
  coordinates: Float64Array,
) => void

function compileLutInput(
  inputStep: StepOfKind<'gamut-to-lut-input'>,
  encodeStep: StepOfKind<'encode-lut-transfer'>,
  lutStep: StepOfKind<'lut3d'>,
  readsDisplay: boolean,
): LutInputReader {
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = inputStep.matrix
  const encodeTransfer = getTransferFunction(encodeStep.transfer)
  if (!encodeTransfer) throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  const encode = encodeTransfer.encode
  const inputIsLegalRange = encodeStep.range === 'legal'
  const domainMin = lutStep.domainMin
  const domainMax = lutStep.domainMax
  const inverseDomainSpanR =
    domainMax[0] === domainMin[0] ? 0 : 1 / (domainMax[0] - domainMin[0])
  const inverseDomainSpanG =
    domainMax[1] === domainMin[1] ? 0 : 1 / (domainMax[1] - domainMin[1])
  const inverseDomainSpanB =
    domainMax[2] === domainMin[2] ? 0 : 1 / (domainMax[2] - domainMin[2])
  const lutInputEncoded: MutableRgb = [0, 0, 0]
  const lutInputDomain: MutableRgb = [0, 0, 0]

  return (scene, start, length, base, coordinates) => {
    for (let i = 0; i < length; i += 3) {
      const index = start + i
      const r = readsDisplay ? base[i] : scene[index]
      const g = readsDisplay ? base[i + 1] : scene[index + 1]
      const b = readsDisplay ? base[i + 2] : scene[index + 2]
      lutInputEncoded[0] = applySignalRangeForLutInput(
        encode(m0 * r + m1 * g + m2 * b),
        inputIsLegalRange,
      )
      lutInputEncoded[1] = applySignalRangeForLutInput(
        encode(m3 * r + m4 * g + m5 * b),
        inputIsLegalRange,
      )
      lutInputEncoded[2] = applySignalRangeForLutInput(
        encode(m6 * r + m7 * g + m8 * b),
        inputIsLegalRange,
      )
      compressLutInputToDomain(
        lutInputEncoded,
        domainMin,
        domainMax,
        lutInputDomain,
      )
      coordinates[i] = normalizeLutSample(
        lutInputDomain[0],
        domainMin[0],
        inverseDomainSpanR,
      )
      coordinates[i + 1] = normalizeLutSample(
        lutInputDomain[1],
        domainMin[1],
        inverseDomainSpanG,
      )
      coordinates[i + 2] = normalizeLutSample(
        lutInputDomain[2],
        domainMin[2],
        inverseDomainSpanB,
      )
    }
  }
}

/**
 * Samples the LUT at the first `length` input coordinates, writing its output
 * signal with the range removed.
 */
type LutSampler = (
  coordinates: Float64Array,
  length: number,
  samples: Float64Array,
) => void

function compileLutSampler(
  lutStep: StepOfKind<'lut3d'>,
  outputStep: StepOfKind<'lut-output-to-srgb' | 'lut-hdr-output-to-srgb'>,
): LutSampler {
  const { data, size } = lutStep
  const outputIsLegalRange = outputStep.range === 'legal'
  const sample: MutableRgb = [0, 0, 0]

  return (coordinates, length, samples) => {
    for (let i = 0; i < length; i += 3) {
      sampleLutTrilinear(
        data,
        size,
        coordinates[i],
        coordinates[i + 1],
        coordinates[i + 2],
        sample,
      )
      samples[i] = removeSignalRangeFromLutOutput(sample[0], outputIsLegalRange)
      samples[i + 1] = removeSignalRangeFromLutOutput(
        sample[1],
        outputIsLegalRange,
      )
      samples[i + 2] = removeSignalRangeFromLutOutput(
        sample[2],
        outputIsLegalRange,
      )
    }
  }
}

/**
 * The stages before a LUT graph's output: `render` writes a block's SDR
 * display light to `base` and its LUT output signal to `samples`, each from
 * their start.
 */
function compileLutBlockStages(steps: LutSteps | HdrLutSteps) {
  const outputStep = steps[11]
  const readInput = compileLutInput(
    steps[8],
    steps[9],
    steps[10],
    outputStep.role === 'display-look',
  )
  const sampleLut = compileLutSampler(steps[10], outputStep)
  const base = new Float64Array(BLOCK_LENGTH)
  const coordinates = new Float64Array(BLOCK_LENGTH)
  const samples = new Float64Array(BLOCK_LENGTH)
  return {
    base,
    samples,
    render(scene: Float32Array, start: number, length: number) {
      writeBaseDisplayBlock(scene, start, length, base, 0)
      readInput(scene, start, length, base, coordinates)
      sampleLut(coordinates, length, samples)
    },
  }
}

/**
 * Writes the scene the look renders to `sceneScratch`: the edited scene mixed
 * by the look strength with the LUT's light (sRGB primaries, linear,
 * unclamped) carried to linear ProPhoto.
 */
function writeLookSceneAt(
  sceneScratch: Float32Array,
  index: number,
  lutLinearR: number,
  lutLinearG: number,
  lutLinearB: number,
  intensity: number,
) {
  sceneScratch[index] = mix(
    sceneScratch[index],
    SRGB_TO_PROPHOTO_MATRIX[0] * lutLinearR +
      SRGB_TO_PROPHOTO_MATRIX[1] * lutLinearG +
      SRGB_TO_PROPHOTO_MATRIX[2] * lutLinearB,
    intensity,
  )
  sceneScratch[index + 1] = mix(
    sceneScratch[index + 1],
    SRGB_TO_PROPHOTO_MATRIX[3] * lutLinearR +
      SRGB_TO_PROPHOTO_MATRIX[4] * lutLinearG +
      SRGB_TO_PROPHOTO_MATRIX[5] * lutLinearB,
    intensity,
  )
  sceneScratch[index + 2] = mix(
    sceneScratch[index + 2],
    SRGB_TO_PROPHOTO_MATRIX[6] * lutLinearR +
      SRGB_TO_PROPHOTO_MATRIX[7] * lutLinearG +
      SRGB_TO_PROPHOTO_MATRIX[8] * lutLinearB,
    intensity,
  )
}

/**
 * The LUT graph's applier. A scene-creative LUT mixes its output with the
 * edited scene in display light, which the output encodes; any other role
 * mixes the two encoded. With `writeLookScene` a scene-creative LUT also
 * leaves the scene its look renders in `sceneScratch`: the edited scene
 * mixed by the look strength with the LUT output in linear ProPhoto,
 * unclamped, as the SDR bytes mix them in display light.
 */
function compileLutSdr(steps: LutSteps, writeLookScene: boolean): SdrRenderer {
  const outputStep = steps[11]
  const decodeTransfer = getTransferFunction(outputStep.transfer)
  if (!decodeTransfer) throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  const decode = decodeTransfer.decode
  const [o0, o1, o2, o3, o4, o5, o6, o7, o8] = outputStep.matrix
  const sceneCreative = outputStep.role === 'scene-creative'
  const intensity = outputStep.intensity
  if (writeLookScene && !sceneCreative) {
    throw new Error('HDR_GAIN_MAP_UNSUPPORTED_PIPELINE')
  }
  const { base, samples, render } = compileLutBlockStages(steps)

  const renderBlock: RenderSdrBlock = (
    sceneScratch,
    start,
    length,
    out,
    offset,
  ) => {
    render(sceneScratch, start, length)
    for (let i = 0; i < length; i += 3) {
      const lutOutputLinearR = decode(samples[i])
      const lutOutputLinearG = decode(samples[i + 1])
      const lutOutputLinearB = decode(samples[i + 2])
      const lutDisplayLinearR =
        o0 * lutOutputLinearR + o1 * lutOutputLinearG + o2 * lutOutputLinearB
      const lutDisplayLinearG =
        o3 * lutOutputLinearR + o4 * lutOutputLinearG + o5 * lutOutputLinearB
      const lutDisplayLinearB =
        o6 * lutOutputLinearR + o7 * lutOutputLinearG + o8 * lutOutputLinearB

      if (writeLookScene) {
        writeLookSceneAt(
          sceneScratch,
          start + i,
          lutDisplayLinearR,
          lutDisplayLinearG,
          lutDisplayLinearB,
          intensity,
        )
      }

      const baseDisplayLinearR = base[i]
      const baseDisplayLinearG = base[i + 1]
      const baseDisplayLinearB = base[i + 2]
      const styledDisplayLinearR = clampMin0(lutDisplayLinearR)
      const styledDisplayLinearG = clampMin0(lutDisplayLinearG)
      const styledDisplayLinearB = clampMin0(lutDisplayLinearB)
      const o = offset + i

      if (sceneCreative) {
        out[o] = mix(baseDisplayLinearR, styledDisplayLinearR, intensity)
        out[o + 1] = mix(baseDisplayLinearG, styledDisplayLinearG, intensity)
        out[o + 2] = mix(baseDisplayLinearB, styledDisplayLinearB, intensity)
        continue
      }

      out[o] = clamp01(
        mix(
          linearToSrgb(baseDisplayLinearR),
          linearToSrgb(styledDisplayLinearR),
          intensity,
        ),
      )
      out[o + 1] = clamp01(
        mix(
          linearToSrgb(baseDisplayLinearG),
          linearToSrgb(styledDisplayLinearG),
          intensity,
        ),
      )
      out[o + 2] = clamp01(
        mix(
          linearToSrgb(baseDisplayLinearB),
          linearToSrgb(styledDisplayLinearB),
          intensity,
        ),
      )
    }
  }
  return { renderBlock, writesDisplayLinear: sceneCreative }
}

/**
 * The applier of a graph whose LUT outputs an HDR signal. The LUT's display
 * light is the look's HDR rendition; its SDR picture is that light through
 * the BT.2390 EETF onto SDR white. Both mix with the edited scene by the look
 * strength in linear light, so at zero strength each is the export without a
 * look. With `writeLookScene` the applier leaves the HDR rendition's scene in
 * `sceneScratch`.
 */
function compileHdrLutSdr(
  steps: HdrLutSteps,
  writeLookScene: boolean,
): SdrRenderer {
  const outputStep = steps[11]
  if (
    outputStep.referenceWhiteNits !== HDR_REFERENCE_WHITE_NITS ||
    outputStep.nominalPeakNits !== HDR_NOMINAL_PEAK_NITS ||
    outputStep.hlgSystemGamma !== HLG_SYSTEM_GAMMA ||
    outputStep.toneMap !== HDR_TO_SDR_TONE_MAP ||
    !isHdrTransfer(outputStep.transfer)
  ) {
    throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  }
  const outputMatrix = outputStep.matrix
  const [o0, o1, o2, o3, o4, o5, o6, o7, o8] = outputMatrix
  const decodeDisplayLight = createHdrDisplayLightDecoder(
    outputStep.transfer,
    outputMatrix,
  )
  const intensity = outputStep.intensity
  const { base, samples, render } = compileLutBlockStages(steps)
  const lutLight: MutableRgb = [0, 0, 0]
  const sdrLook: MutableRgb = [0, 0, 0]

  const renderBlock: RenderSdrBlock = (
    sceneScratch,
    start,
    length,
    out,
    offset,
  ) => {
    render(sceneScratch, start, length)
    for (let i = 0; i < length; i += 3) {
      decodeDisplayLight(samples[i], samples[i + 1], samples[i + 2], lutLight)
      const lightR = lutLight[0]
      const lightG = lutLight[1]
      const lightB = lutLight[2]
      const lutDisplayLinearR = o0 * lightR + o1 * lightG + o2 * lightB
      const lutDisplayLinearG = o3 * lightR + o4 * lightG + o5 * lightB
      const lutDisplayLinearB = o6 * lightR + o7 * lightG + o8 * lightB

      if (writeLookScene) {
        writeLookSceneAt(
          sceneScratch,
          start + i,
          lutDisplayLinearR,
          lutDisplayLinearG,
          lutDisplayLinearB,
          intensity,
        )
      }

      toneMapHdrToSdr(
        clampMin0(lutDisplayLinearR),
        clampMin0(lutDisplayLinearG),
        clampMin0(lutDisplayLinearB),
        sdrLook,
      )
      const o = offset + i
      out[o] = mix(base[i], sdrLook[0], intensity)
      out[o + 1] = mix(base[i + 1], sdrLook[1], intensity)
      out[o + 2] = mix(base[i + 2], sdrLook[2], intensity)
    }
  }
  return { renderBlock, writesDisplayLinear: true }
}

/**
 * The graph's applier. With `hdr` the graph must have an HDR rendition, and
 * the color stage leaves that rendition's source in `sceneScratch` and computes
 * the same SDR signal.
 */
function compileGraphStages(
  graph: SupportedExportColorGraphDescriptor,
  { hdr = false }: { hdr?: boolean } = {},
): SdrGraphStages {
  if (hdr && !resolveHdrGainMapSupport(graph).supported) {
    throw new Error('HDR_GAIN_MAP_UNSUPPORTED_PIPELINE')
  }
  const { steps } = graph
  let renderer: SdrRenderer
  if (
    graph.lookContract === null &&
    hasStepKinds(steps, EXPORT_PLAIN_STEP_KINDS)
  ) {
    renderer = PLAIN_SDR
  } else if (hasStepKinds(steps, EXPORT_HDR_LUT_STEP_KINDS)) {
    renderer = compileHdrLutSdr(steps, hdr)
  } else if (hasStepKinds(steps, EXPORT_LUT_STEP_KINDS)) {
    renderer = compileLutSdr(steps, hdr)
  } else {
    throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  }
  return { ...renderer, prepareScene: compileSceneStage(steps) }
}

/**
 * What the graph's look reads at each scene sample: the edited scene (linear
 * ProPhoto RGB, as the processor's float rows hold it) through the scene
 * steps, carried to the look's input and normalized as the table sampler
 * reads it, each channel in [0, 1]. For a display-sRGB look such as a recipe
 * this is the color a control point's source names. Strength plays no part.
 */
export function readLookInput(
  graph: SupportedExportColorGraphDescriptor,
  scene: Float32Array,
): Float64Array {
  if (scene.length % CHANNELS_PER_PIXEL !== 0)
    throw new TypeError('LOOK_INPUT_INVALID_SAMPLES')
  const { steps } = graph
  const lut = hasStepKinds(steps, EXPORT_HDR_LUT_STEP_KINDS)
    ? steps
    : hasStepKinds(steps, EXPORT_LUT_STEP_KINDS)
      ? steps
      : null
  if (!lut) throw new Error('LOOK_INPUT_NO_LOOK')
  const readInput = compileLutInput(
    lut[8],
    lut[9],
    lut[10],
    lut[11].role === 'display-look',
  )
  const sceneScratch = new Float32Array(scene.length)
  compileSceneStage(lut)(scene, sceneScratch)
  const out = new Float64Array(scene.length)
  const base = new Float64Array(BLOCK_LENGTH)
  const coordinates = new Float64Array(BLOCK_LENGTH)
  for (let start = 0; start < scene.length; start += BLOCK_LENGTH) {
    const length = Math.min(BLOCK_LENGTH, scene.length - start)
    writeBaseDisplayBlock(sceneScratch, start, length, base, 0)
    readInput(sceneScratch, start, length, base, coordinates)
    out.set(coordinates.subarray(0, length), start)
  }
  return out
}

export type RowBandProcessor<Output extends SdrBand = Uint8Array> = {
  rowBandRows: number
  reusesOutputBuffer: boolean
  processFloatRows: (source: Float32Array, rowCount: number) => Output
  processUint16Rows: (source: Uint16Array, rowCount: number) => Output
}

type RowBandSettings = {
  width: number
  rowBandRows: number
  graph: SupportedExportColorGraphDescriptor
}

export type CreateRowBandProcessorInput = RowBandSettings & {
  output?: 'rgb8' | 'srgb-f64'
}

function assertPositiveSafeInteger(value: number, errorCode: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(errorCode)
  }
}

function expectedRowLength(width: number, rowCount: number) {
  return width * rowCount * CHANNELS_PER_PIXEL
}

function validateRows(
  sourceLength: number,
  width: number,
  rowBandRows: number,
  rowCount: number,
) {
  assertPositiveSafeInteger(rowCount, 'ROW_BAND_PROCESSOR_INVALID_ROW_COUNT')
  if (rowCount > rowBandRows) {
    throw new Error('ROW_BAND_PROCESSOR_INVALID_ROW_COUNT')
  }

  const expectedLength = expectedRowLength(width, rowCount)
  if (
    !Number.isSafeInteger(expectedLength) ||
    sourceLength !== expectedLength
  ) {
    throw new Error('ROW_BAND_PROCESSOR_INVALID_SOURCE_LENGTH')
  }

  return expectedLength
}

/** Encoded sRGB in [0, 1], after the SDR clamp and before rounding to an output code. */
export function createRowBandProcessor(
  input: RowBandSettings & { output: 'srgb-f64' },
): RowBandProcessor<Float64Array>
export function createRowBandProcessor(
  input: RowBandSettings & { output?: 'rgb8' },
): RowBandProcessor
export function createRowBandProcessor(
  input: CreateRowBandProcessorInput,
): RowBandProcessor<SdrBand>
export function createRowBandProcessor({
  width,
  rowBandRows,
  graph,
  output = 'rgb8',
}: CreateRowBandProcessorInput): RowBandProcessor<SdrBand> {
  assertPositiveSafeInteger(width, 'ROW_BAND_PROCESSOR_INVALID_WIDTH')
  assertPositiveSafeInteger(
    rowBandRows,
    'ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS',
  )

  const maxLength = expectedRowLength(width, rowBandRows)
  if (!Number.isSafeInteger(maxLength)) {
    throw new TypeError('ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS')
  }

  const stages = compileGraphStages(graph)
  const floatScratch = new Float32Array(maxLength)
  const sceneScratch = new Float32Array(maxLength)
  const outputScratch =
    output === 'srgb-f64'
      ? new Float64Array(maxLength)
      : new Uint8Array(maxLength)
  const applyGraph = bindSdrOutput(stages, outputScratch)

  function processFloatRows(source: Float32Array, rowCount: number) {
    const length = validateRows(source.length, width, rowBandRows, rowCount)
    applyGraph(source, sceneScratch)
    return outputScratch.subarray(0, length)
  }

  function processUint16Rows(source: Uint16Array, rowCount: number) {
    const length = validateRows(source.length, width, rowBandRows, rowCount)
    for (let index = 0; index < length; index += 1) {
      floatScratch[index] = (source[index] ?? 0) / UINT16_MAX
    }

    return processFloatRows(floatScratch.subarray(0, length), rowCount)
  }

  return {
    rowBandRows,
    reusesOutputBuffer: true,
    processFloatRows,
    processUint16Rows,
  }
}

export type HdrGainMapRows = {
  /** The SDR export's bytes, exactly as `createRowBandProcessor` writes them. */
  sdr: Uint8Array
  /** One gain map code per SDR sample (3 channels, full resolution). */
  gainMap: Uint8Array
}

export type HdrGainMapRowBandProcessor = {
  rowBandRows: number
  processUint16Rows: (source: Uint16Array, rowCount: number) => HdrGainMapRows
}

/**
 * The row-band processor of a gain-map export: the graph's SDR bytes plus
 * the gain map that lifts them to the HDR rendition. It refuses a graph
 * without an HDR rendition (`resolveHdrGainMapSupport`).
 */
export function createHdrGainMapRowBandProcessor({
  width,
  rowBandRows,
  graph,
}: RowBandSettings): HdrGainMapRowBandProcessor {
  assertPositiveSafeInteger(width, 'ROW_BAND_PROCESSOR_INVALID_WIDTH')
  assertPositiveSafeInteger(
    rowBandRows,
    'ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS',
  )

  const maxLength = expectedRowLength(width, rowBandRows)
  if (!Number.isSafeInteger(maxLength)) {
    throw new TypeError('ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS')
  }
  const stages = compileGraphStages(graph, { hdr: true })
  const floatScratch = new Float32Array(maxLength)
  const sceneScratch = new Float32Array(maxLength)
  const sdrScratch = new Uint8Array(maxLength)
  const applyGraph = bindSdrOutput(stages, sdrScratch)
  const gainMapScratch = new Uint8Array(maxLength)

  return {
    rowBandRows,
    processUint16Rows(source, rowCount) {
      const length = validateRows(source.length, width, rowBandRows, rowCount)
      const linear = floatScratch.subarray(0, length)
      for (let index = 0; index < length; index += 1) {
        linear[index] = (source[index] ?? 0) / UINT16_MAX
      }
      const sdr = sdrScratch.subarray(0, length)
      const gainMap = gainMapScratch.subarray(0, length)
      applyGraph(linear, sceneScratch)
      encodeHdrGainMapRows(sceneScratch, sdr, gainMap, length)
      return { sdr, gainMap }
    },
  }
}

export type HdrPreviewRowBandProcessor = {
  rowBandRows: number
  /** Preview bytes (sRGB, three per pixel) for the view; reused per call. */
  processUint16Rows: (source: Uint16Array, rowCount: number) => Uint8Array
}

/**
 * The row-band processor of an HDR preview view: what the gain-map export's
 * HDR rendition holds, drawn for an SDR display. It refuses a graph without
 * an HDR rendition, as the gain-map export does.
 */
export function createHdrPreviewRowBandProcessor({
  width,
  rowBandRows,
  graph,
  view,
}: RowBandSettings & {
  view: HdrPreviewView
}): HdrPreviewRowBandProcessor {
  assertPositiveSafeInteger(width, 'ROW_BAND_PROCESSOR_INVALID_WIDTH')
  assertPositiveSafeInteger(
    rowBandRows,
    'ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS',
  )

  const maxLength = expectedRowLength(width, rowBandRows)
  if (!Number.isSafeInteger(maxLength)) {
    throw new TypeError('ROW_BAND_PROCESSOR_INVALID_ROW_BAND_ROWS')
  }
  const stages = compileGraphStages(graph, { hdr: true })
  const floatScratch = new Float32Array(maxLength)
  const sceneScratch = new Float32Array(maxLength)
  const sdrScratch = new Uint8Array(maxLength)
  const applyGraph = bindSdrOutput(stages, sdrScratch)
  const outScratch = new Uint8Array(maxLength)

  return {
    rowBandRows,
    processUint16Rows(source, rowCount) {
      const length = validateRows(source.length, width, rowBandRows, rowCount)
      const linear = floatScratch.subarray(0, length)
      for (let index = 0; index < length; index += 1) {
        linear[index] = (source[index] ?? 0) / UINT16_MAX
      }
      const sdr = sdrScratch.subarray(0, length)
      const out = outScratch.subarray(0, length)
      applyGraph(linear, sceneScratch)
      encodeHdrPreviewRows(sceneScratch, sdr, view, out, length)
      return out
    },
  }
}
