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
import { clamp01, mix, sampleLutTrilinear } from './lut3d'
import { getGamutMatrix } from './matrix'
import { getTransferFunction } from './registry'
import { applyUserSaturationTo } from './saturation'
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

function applyUserContrastScalarTo(
  r: number,
  g: number,
  b: number,
  step: StepOfKind<'user-contrast'>,
  out: MutableRgb,
) {
  if (step.amount === 0) {
    out[0] = r
    out[1] = g
    out[2] = b
    return out
  }

  const positiveR = Math.max(r, 0)
  const positiveG = Math.max(g, 0)
  const positiveB = Math.max(b, 0)
  const y =
    step.luminanceCoefficients[0] * positiveR +
    step.luminanceCoefficients[1] * positiveG +
    step.luminanceCoefficients[2] * positiveB
  const scale = contrastScaleFromLuminance(y, step.factor, step.pivot)
  out[0] = positiveR * scale
  out[1] = positiveG * scale
  out[2] = positiveB * scale
  return out
}

function applyUserRegionalToneScalarTo(
  r: number,
  g: number,
  b: number,
  step: StepOfKind<'user-regional-tone'>,
  out: MutableRgb,
) {
  if (!hasRegionalTone(step)) {
    out[0] = r
    out[1] = g
    out[2] = b
    return out
  }

  const positiveR = Math.max(r, 0)
  const positiveG = Math.max(g, 0)
  const positiveB = Math.max(b, 0)
  const y =
    step.luminanceCoefficients[0] * positiveR +
    step.luminanceCoefficients[1] * positiveG +
    step.luminanceCoefficients[2] * positiveB
  const scale = regionalToneScaleFromLuminance(y, step)

  out[0] = positiveR * scale
  out[1] = positiveG * scale
  out[2] = positiveB * scale
  return out
}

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
 * The scene steps both graphs share, from the RAW render exposure through
 * selective color, written to `sceneScratch` in linear ProPhoto.
 */
function compileSceneStage(
  steps: PlainSteps | LutSteps | HdrLutSteps,
): (linear: Float32Array, sceneScratch: Float32Array) => void {
  const rawRenderExposureMultiplier = getRawRenderExposureMultiplier(steps[1])
  const colorBalanceGain = getUserColorBalanceGain(steps[2])
  const exposureMultiplier = getUserExposureMultiplier(steps[3])
  const contrastStep = steps[4]
  const regionalToneStep = steps[5]
  const saturationStep = steps[6]
  const isSatIdentity =
    saturationStep.saturation === 0 && saturationStep.vibrance === 0
  const neutralExposureBalanceAndTone =
    rawRenderExposureMultiplier === 1 &&
    exposureMultiplier === 1 &&
    colorBalanceGain.every((gain) => gain === 1) &&
    contrastStep.amount === 0 &&
    !hasRegionalTone(regionalToneStep)
  const applySelectiveColor = compileSelectiveColor(steps[7])
  const toneScratch: MutableRgb = [0, 0, 0]

  return (linear, sceneScratch) => {
    const length = linear.length
    if (neutralExposureBalanceAndTone) {
      sceneScratch.set(linear)
    } else {
      for (let index = 0; index < length; index += 3) {
        const baseR = (linear[index] ?? 0) * rawRenderExposureMultiplier
        const baseG = (linear[index + 1] ?? 0) * rawRenderExposureMultiplier
        const baseB = (linear[index + 2] ?? 0) * rawRenderExposureMultiplier
        const exposedR = baseR * colorBalanceGain[0] * exposureMultiplier
        const exposedG = baseG * colorBalanceGain[1] * exposureMultiplier
        const exposedB = baseB * colorBalanceGain[2] * exposureMultiplier
        const contrasted = applyUserContrastScalarTo(
          exposedR,
          exposedG,
          exposedB,
          contrastStep,
          toneScratch,
        )
        const scene = applyUserRegionalToneScalarTo(
          contrasted[0],
          contrasted[1],
          contrasted[2],
          regionalToneStep,
          toneScratch,
        )
        sceneScratch[index] = scene[0]
        sceneScratch[index + 1] = scene[1]
        sceneScratch[index + 2] = scene[2]
      }
    }

    if (!isSatIdentity) {
      for (let index = 0; index < length; index += 3) {
        applyUserSaturationTo(
          sceneScratch,
          index,
          saturationStep.saturation,
          saturationStep.vibrance,
        )
      }
    }

    applySelectiveColor(sceneScratch, length)
  }
}

type SdrBand = Uint8Array | Float64Array

function setEncodedSrgb(
  encoded: Float64Array,
  offset: number,
  red: number,
  green: number,
  blue: number,
) {
  encoded[offset] = clamp01(red)
  encoded[offset + 1] = clamp01(green)
  encoded[offset + 2] = clamp01(blue)
}

/** Write clamped, encoded sRGB for `length` channels starting at `start` in the scene. */
type RenderSdrBlock = (
  scene: Float32Array,
  start: number,
  length: number,
  encoded: Float64Array,
) => void
type SdrGraphStages = {
  prepareScene: ReturnType<typeof compileSceneStage>
  renderBlock: RenderSdrBlock
}

/** RGB8 quantizes cache-sized blocks of the same signal the float output receives directly. */
function bindSdrOutput(
  { prepareScene, renderBlock }: SdrGraphStages,
  output: SdrBand,
) {
  if (output instanceof Float64Array) {
    return (linear: Float32Array, scene: Float32Array) => {
      prepareScene(linear, scene)
      renderBlock(scene, 0, linear.length, output)
    }
  }
  const block = new Float64Array(
    Math.min(256 * CHANNELS_PER_PIXEL, output.length),
  )
  return (linear: Float32Array, scene: Float32Array) => {
    prepareScene(linear, scene)
    for (let start = 0; start < linear.length; start += block.length) {
      const length = Math.min(block.length, linear.length - start)
      renderBlock(scene, start, length, block)
      for (let i = 0; i < length; i += 3) {
        const dest = start + i
        output[dest] = Math.round(255 * block[i])
        output[dest + 1] = Math.round(255 * block[i + 1])
        output[dest + 2] = Math.round(255 * block[i + 2])
      }
    }
  }
}

function compilePlainSdr(): RenderSdrBlock {
  const base: MutableRgb = [0, 0, 0]
  return (sceneScratch, start, length, encoded) => {
    for (let i = 0; i < length; i += 3) {
      const index = start + i
      const sceneR = sceneScratch[index]
      const sceneG = sceneScratch[index + 1]
      const sceneB = sceneScratch[index + 2]
      writeBaseDisplayLinear(sceneR, sceneG, sceneB, base)
      setEncodedSrgb(
        encoded,
        i,
        linearToSrgb(base[0]),
        linearToSrgb(base[1]),
        linearToSrgb(base[2]),
      )
    }
  }
}

/**
 * Carries one pixel of the edited scene (linear ProPhoto) and its SDR display
 * light to the look's input: its gamut, transfer and range, compressed into
 * the table's domain and normalized as the table sampler reads it, each
 * channel in [0, 1]. A display look reads the display light; every other
 * role reads the scene in its input gamut.
 */
type LutInputReader = (
  sceneR: number,
  sceneG: number,
  sceneB: number,
  baseDisplayLinearR: number,
  baseDisplayLinearG: number,
  baseDisplayLinearB: number,
  coordinates: MutableRgb,
) => void

function compileLutInput(
  inputStep: StepOfKind<'gamut-to-lut-input'>,
  encodeStep: StepOfKind<'encode-lut-transfer'>,
  lutStep: StepOfKind<'lut3d'>,
  readsDisplay: boolean,
): LutInputReader {
  const inputMatrix = inputStep.matrix
  const encodeTransfer = getTransferFunction(encodeStep.transfer)
  if (!encodeTransfer) throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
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

  return (
    sceneR,
    sceneG,
    sceneB,
    baseDisplayLinearR,
    baseDisplayLinearG,
    baseDisplayLinearB,
    coordinates,
  ) => {
    const r = readsDisplay ? baseDisplayLinearR : sceneR
    const g = readsDisplay ? baseDisplayLinearG : sceneG
    const b = readsDisplay ? baseDisplayLinearB : sceneB
    const lutInputLinearR =
      inputMatrix[0] * r + inputMatrix[1] * g + inputMatrix[2] * b
    const lutInputLinearG =
      inputMatrix[3] * r + inputMatrix[4] * g + inputMatrix[5] * b
    const lutInputLinearB =
      inputMatrix[6] * r + inputMatrix[7] * g + inputMatrix[8] * b

    lutInputEncoded[0] = applySignalRangeForLutInput(
      encodeTransfer.encode(lutInputLinearR),
      inputIsLegalRange,
    )
    lutInputEncoded[1] = applySignalRangeForLutInput(
      encodeTransfer.encode(lutInputLinearG),
      inputIsLegalRange,
    )
    lutInputEncoded[2] = applySignalRangeForLutInput(
      encodeTransfer.encode(lutInputLinearB),
      inputIsLegalRange,
    )
    compressLutInputToDomain(
      lutInputEncoded,
      domainMin,
      domainMax,
      lutInputDomain,
    )
    coordinates[0] = normalizeLutSample(
      lutInputDomain[0],
      domainMin[0],
      inverseDomainSpanR,
    )
    coordinates[1] = normalizeLutSample(
      lutInputDomain[1],
      domainMin[1],
      inverseDomainSpanG,
    )
    coordinates[2] = normalizeLutSample(
      lutInputDomain[2],
      domainMin[2],
      inverseDomainSpanB,
    )
  }
}

/** Samples the LUT at a pixel's input, writing its output signal with the range removed. */
type LutSampler = LutInputReader

function compileLutSampler(
  inputStep: StepOfKind<'gamut-to-lut-input'>,
  encodeStep: StepOfKind<'encode-lut-transfer'>,
  lutStep: StepOfKind<'lut3d'>,
  outputStep: StepOfKind<'lut-output-to-srgb' | 'lut-hdr-output-to-srgb'>,
): LutSampler {
  const readInput = compileLutInput(
    inputStep,
    encodeStep,
    lutStep,
    outputStep.role === 'display-look',
  )
  const outputIsLegalRange = outputStep.range === 'legal'
  const coordinates: MutableRgb = [0, 0, 0]

  return (
    sceneR,
    sceneG,
    sceneB,
    baseDisplayLinearR,
    baseDisplayLinearG,
    baseDisplayLinearB,
    out,
  ) => {
    readInput(
      sceneR,
      sceneG,
      sceneB,
      baseDisplayLinearR,
      baseDisplayLinearG,
      baseDisplayLinearB,
      coordinates,
    )
    sampleLutTrilinear(
      lutStep.data,
      lutStep.size,
      coordinates[0],
      coordinates[1],
      coordinates[2],
      out,
    )
    out[0] = removeSignalRangeFromLutOutput(out[0], outputIsLegalRange)
    out[1] = removeSignalRangeFromLutOutput(out[1], outputIsLegalRange)
    out[2] = removeSignalRangeFromLutOutput(out[2], outputIsLegalRange)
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
 * The LUT graph's applier. With `writeLookScene` a scene-creative LUT also
 * leaves the scene its look renders in `sceneScratch`: the edited scene
 * mixed by the look strength with the LUT output in linear ProPhoto,
 * unclamped, as the SDR bytes mix them in display light.
 */
function compileLutSdr(
  steps: LutSteps,
  writeLookScene: boolean,
): RenderSdrBlock {
  const outputStep = steps[11]
  const sampleLut = compileLutSampler(steps[8], steps[9], steps[10], outputStep)
  const outputMatrix = outputStep.matrix
  const decodeTransfer = getTransferFunction(outputStep.transfer)
  if (!decodeTransfer) throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  const role = outputStep.role
  const intensity = outputStep.intensity
  if (writeLookScene && role !== 'scene-creative') {
    throw new Error('HDR_GAIN_MAP_UNSUPPORTED_PIPELINE')
  }
  const base: MutableRgb = [0, 0, 0]
  const lutSample: MutableRgb = [0, 0, 0]

  return (sceneScratch, start, length, encoded) => {
    for (let i = 0; i < length; i += 3) {
      const index = start + i
      const sceneR = sceneScratch[index]
      const sceneG = sceneScratch[index + 1]
      const sceneB = sceneScratch[index + 2]
      writeBaseDisplayLinear(sceneR, sceneG, sceneB, base)
      const baseDisplayLinearR = base[0]
      const baseDisplayLinearG = base[1]
      const baseDisplayLinearB = base[2]
      sampleLut(
        sceneR,
        sceneG,
        sceneB,
        baseDisplayLinearR,
        baseDisplayLinearG,
        baseDisplayLinearB,
        lutSample,
      )

      const lutOutputLinearR = decodeTransfer.decode(lutSample[0])
      const lutOutputLinearG = decodeTransfer.decode(lutSample[1])
      const lutOutputLinearB = decodeTransfer.decode(lutSample[2])
      const lutDisplayLinearR =
        outputMatrix[0] * lutOutputLinearR +
        outputMatrix[1] * lutOutputLinearG +
        outputMatrix[2] * lutOutputLinearB
      const lutDisplayLinearG =
        outputMatrix[3] * lutOutputLinearR +
        outputMatrix[4] * lutOutputLinearG +
        outputMatrix[5] * lutOutputLinearB
      const lutDisplayLinearB =
        outputMatrix[6] * lutOutputLinearR +
        outputMatrix[7] * lutOutputLinearG +
        outputMatrix[8] * lutOutputLinearB

      if (writeLookScene) {
        writeLookSceneAt(
          sceneScratch,
          index,
          lutDisplayLinearR,
          lutDisplayLinearG,
          lutDisplayLinearB,
          intensity,
        )
      }

      const styledDisplayLinearR = clampMin0(lutDisplayLinearR)
      const styledDisplayLinearG = clampMin0(lutDisplayLinearG)
      const styledDisplayLinearB = clampMin0(lutDisplayLinearB)

      if (role === 'scene-creative') {
        setEncodedSrgb(
          encoded,
          i,
          linearToSrgb(
            mix(baseDisplayLinearR, styledDisplayLinearR, intensity),
          ),
          linearToSrgb(
            mix(baseDisplayLinearG, styledDisplayLinearG, intensity),
          ),
          linearToSrgb(
            mix(baseDisplayLinearB, styledDisplayLinearB, intensity),
          ),
        )
        continue
      }

      setEncodedSrgb(
        encoded,
        i,
        mix(
          linearToSrgb(baseDisplayLinearR),
          linearToSrgb(styledDisplayLinearR),
          intensity,
        ),
        mix(
          linearToSrgb(baseDisplayLinearG),
          linearToSrgb(styledDisplayLinearG),
          intensity,
        ),
        mix(
          linearToSrgb(baseDisplayLinearB),
          linearToSrgb(styledDisplayLinearB),
          intensity,
        ),
      )
    }
  }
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
): RenderSdrBlock {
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
  const sampleLut = compileLutSampler(steps[8], steps[9], steps[10], outputStep)
  const outputMatrix = outputStep.matrix
  const decodeDisplayLight = createHdrDisplayLightDecoder(
    outputStep.transfer,
    outputMatrix,
  )
  const intensity = outputStep.intensity
  const base: MutableRgb = [0, 0, 0]
  const lutSample: MutableRgb = [0, 0, 0]
  const lutLight: MutableRgb = [0, 0, 0]
  const sdrLook: MutableRgb = [0, 0, 0]

  return (sceneScratch, start, length, encoded) => {
    for (let i = 0; i < length; i += 3) {
      const index = start + i
      const sceneR = sceneScratch[index]
      const sceneG = sceneScratch[index + 1]
      const sceneB = sceneScratch[index + 2]
      writeBaseDisplayLinear(sceneR, sceneG, sceneB, base)
      sampleLut(sceneR, sceneG, sceneB, base[0], base[1], base[2], lutSample)
      decodeDisplayLight(lutSample[0], lutSample[1], lutSample[2], lutLight)

      const lutDisplayLinearR =
        outputMatrix[0] * lutLight[0] +
        outputMatrix[1] * lutLight[1] +
        outputMatrix[2] * lutLight[2]
      const lutDisplayLinearG =
        outputMatrix[3] * lutLight[0] +
        outputMatrix[4] * lutLight[1] +
        outputMatrix[5] * lutLight[2]
      const lutDisplayLinearB =
        outputMatrix[6] * lutLight[0] +
        outputMatrix[7] * lutLight[1] +
        outputMatrix[8] * lutLight[2]

      if (writeLookScene) {
        writeLookSceneAt(
          sceneScratch,
          index,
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
      setEncodedSrgb(
        encoded,
        i,
        linearToSrgb(mix(base[0], sdrLook[0], intensity)),
        linearToSrgb(mix(base[1], sdrLook[1], intensity)),
        linearToSrgb(mix(base[2], sdrLook[2], intensity)),
      )
    }
  }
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
  let renderBlock: RenderSdrBlock
  if (
    graph.lookContract === null &&
    hasStepKinds(steps, EXPORT_PLAIN_STEP_KINDS)
  ) {
    renderBlock = compilePlainSdr()
  } else if (hasStepKinds(steps, EXPORT_HDR_LUT_STEP_KINDS)) {
    renderBlock = compileHdrLutSdr(steps, hdr)
  } else if (hasStepKinds(steps, EXPORT_LUT_STEP_KINDS)) {
    renderBlock = compileLutSdr(steps, hdr)
  } else {
    throw new Error('FULL_RES_EXPORT_UNSUPPORTED_PIPELINE')
  }
  return { prepareScene: compileSceneStage(steps), renderBlock }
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
  const base: MutableRgb = [0, 0, 0]
  const coordinates: MutableRgb = [0, 0, 0]
  for (let i = 0; i < scene.length; i += CHANNELS_PER_PIXEL) {
    writeBaseDisplayLinear(
      sceneScratch[i],
      sceneScratch[i + 1],
      sceneScratch[i + 2],
      base,
    )
    readInput(
      sceneScratch[i],
      sceneScratch[i + 1],
      sceneScratch[i + 2],
      base[0],
      base[1],
      base[2],
      coordinates,
    )
    out[i] = coordinates[0]
    out[i + 1] = coordinates[1]
    out[i + 2] = coordinates[2]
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
