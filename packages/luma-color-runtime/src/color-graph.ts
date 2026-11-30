import { resolveColorBalanceParams } from './color-balance'
import type { ColorGamutId } from './constants'
import { HDR_TO_SDR_TONE_MAP } from './hdr-output'
import {
  HDR_NOMINAL_PEAK_NITS,
  HDR_REFERENCE_WHITE_NITS,
  HLG_SYSTEM_GAMMA,
} from './hdr-reference'
import type { HdrTransferFunctionId, TransferFunctionId } from './log-encoding'
import { isHdrTransfer } from './log-encoding'
import type {
  Look,
  LookContract,
  LookOperator,
  LookSignal,
  TableLookOperator,
} from './look'
import { validateLook } from './look'
import type { Mat3 } from './matrix'
import { getGamutMatrix, mat3Identity } from './matrix'
import type { RawRenderExposure } from './raw-render-exposure'
import type { LUTRole } from './registry'
import {
  normalizeSaturationParams,
  SKIN_HUE_CENTER_DEG,
  SKIN_HUE_SIGMA_DEG,
  SKIN_PROTECT_STRENGTH,
  USER_SATURATION_MAX_FACTOR,
  USER_VIBRANCE_MAX_FACTOR,
  VIBRANCE_CHROMA_REF,
} from './saturation'
import type {
  LumaColorSelectiveColorParams,
  UserSelectiveColorGraphStep,
} from './selective-color'
import {
  CHROMA_CLAMP_HIGH,
  CHROMA_CLAMP_LOW,
  LUT_CONSTANTS_VERSION,
  normalizeSelectiveColorParams,
} from './selective-color'
import { resolveToneParams } from './tone'
import type { UserColorIntent } from './user-color-intent'

/** Each parametric operator without the table fields its step already carries. */
type ParametricDeclaration =
  Exclude<LookOperator, TableLookOperator> extends infer Operator
    ? Operator extends unknown
      ? Omit<Operator, 'size' | 'domainMin' | 'domainMax' | 'data'>
      : never
    : never

export type ExportColorGraphStep =
  | { kind: 'input-linear-prophoto' }
  | { kind: 'raw-render-exposure'; ev: number; multiplier: number }
  | {
      kind: 'user-color-balance'
      temperature: number
      tint: number
      gain: readonly [number, number, number]
      operator: 'linear-prophoto-relative-rgb-gain'
      luminanceCoefficients: readonly [number, number, number]
    }
  | { kind: 'user-exposure'; ev: number; multiplier: number }
  | {
      kind: 'user-contrast'
      amount: number
      factor: number
      pivot: number
      operator: 'linear-prophoto-luminance-scale'
      luminanceCoefficients: readonly [number, number, number]
      zeroLuminanceMode: 'return-black'
    }
  | {
      kind: 'user-regional-tone'
      highlights: number
      shadows: number
      whites: number
      blacks: number
      operator: 'linear-prophoto-log-luminance-regions'
      pivot: number
      luminanceCoefficients: readonly [number, number, number]
      zeroLuminanceMode: 'return-black'
    }
  | UserSelectiveColorGraphStep
  | {
      kind: 'user-saturation'
      operator: 'oklab-chroma-with-skin-protection'
      saturation: number
      vibrance: number
      satMaxFactor: number
      vibMaxFactor: number
      chromaRef: number
      skinHueCenterDeg: number
      skinHueSigmaDeg: number
      skinProtectStrength: number
    }
  | { kind: 'gamut-to-lut-input'; matrix: Mat3; gamut: ColorGamutId }
  | {
      kind: 'encode-lut-transfer'
      transfer: TransferFunctionId
      range: LookSignal['range']
    }
  | {
      kind: 'lut3d'
      size: TableLookOperator['size']
      data: Float32Array
      domainMin: TableLookOperator['domainMin']
      domainMax: TableLookOperator['domainMax']
      /** What a parametric look declares beyond the table baked from it. */
      parametric?: ParametricDeclaration
    }
  | {
      kind: 'lut-output-to-srgb'
      matrix: Mat3
      transfer: TransferFunctionId
      range: LookSignal['range']
      role: LUTRole
      intensity: number
    }
  | {
      /**
       * A LUT whose output is an HDR signal: its display light (BT.2100 EOTF
       * of the reference display, 1.0 at reference white) mixed by the look
       * strength with the edited scene, in linear light. The SDR picture
       * takes the LUT's light through `toneMap` before that mix.
       */
      kind: 'lut-hdr-output-to-srgb'
      matrix: Mat3
      transfer: HdrTransferFunctionId
      range: LookSignal['range']
      role: LUTRole
      intensity: number
      referenceWhiteNits: number
      nominalPeakNits: number
      hlgSystemGamma: number
      toneMap: typeof HDR_TO_SDR_TONE_MAP
    }
  | { kind: 'output-srgb' }

export type ExportColorGraphDescriptor =
  | {
      supported: true
      outputGamut: 'srgb-rec709'
      outputTransfer: 'srgb'
      lookContract: LookContract | null
      steps: ExportColorGraphStep[]
    }
  | {
      supported: false
      reason: 'unsupported-pipeline'
      message: string
      steps: []
    }

export type SupportedExportColorGraphDescriptor = Extract<
  ExportColorGraphDescriptor,
  { supported: true }
>

const EXPORT_SCENE_STEP_KINDS = [
  'input-linear-prophoto',
  'raw-render-exposure',
  'user-color-balance',
  'user-exposure',
  'user-contrast',
  'user-regional-tone',
  'user-saturation',
  'user-selective-color',
] as const

/** The step sequence of a supported export graph without a LUT. */
export const EXPORT_PLAIN_STEP_KINDS = [
  ...EXPORT_SCENE_STEP_KINDS,
  'output-srgb',
] as const

/** The step sequence of a supported export graph that applies a LUT. */
export const EXPORT_LUT_STEP_KINDS = [
  ...EXPORT_SCENE_STEP_KINDS,
  'gamut-to-lut-input',
  'encode-lut-transfer',
  'lut3d',
  'lut-output-to-srgb',
  'output-srgb',
] as const

/** The step sequence of a supported export graph whose LUT outputs HDR. */
export const EXPORT_HDR_LUT_STEP_KINDS = [
  ...EXPORT_SCENE_STEP_KINDS,
  'gamut-to-lut-input',
  'encode-lut-transfer',
  'lut3d',
  'lut-hdr-output-to-srgb',
  'output-srgb',
] as const

const OUTPUT_GAMUT = 'srgb-rec709'
const OUTPUT_TRANSFER = 'srgb'
const IDENTITY_RAW_RENDER_EXPOSURE: RawRenderExposure = {
  ev: 0,
  multiplier: 1,
  source: 'identity',
}

/**
 * The confirmed look and its apply parameters, including RAW render exposure. Missing
 * scalar user fields read as neutral; HSL is required as complete bands, so
 * partial HSL goes through `normalizeColorGraphIntent` first.
 */
export interface ExportColorGraphInput extends Partial<
  Omit<UserColorIntent, 'selectiveColor'>
> {
  readonly look: Look | null
  readonly intensity: number
  readonly rawRenderExposure?: RawRenderExposure
  readonly selectiveColor: LumaColorSelectiveColorParams['selectiveColor']
}

export function resolveExportColorGraph(
  input: ExportColorGraphInput,
): ExportColorGraphDescriptor {
  if (input.look !== null) {
    const [issue] = validateLook(input.look)
    if (issue)
      return {
        supported: false,
        reason: 'unsupported-pipeline',
        message: issue.message,
        steps: [],
      }
  }
  const rawRenderExposure =
    input.rawRenderExposure ?? IDENTITY_RAW_RENDER_EXPOSURE
  const colorBalance = resolveColorBalanceParams({
    userTemperature: input.userTemperature,
    userTint: input.userTint,
  })
  const tone = resolveToneParams({
    userExposureEv: input.userExposureEv,
    userContrast: input.userContrast,
    userHighlights: input.userHighlights,
    userShadows: input.userShadows,
    userWhites: input.userWhites,
    userBlacks: input.userBlacks,
  })
  const selectiveColorBands = normalizeSelectiveColorParams({
    selectiveColor: input.selectiveColor,
  })
  const satParams = normalizeSaturationParams({
    userSaturation: input.userSaturation,
    userVibrance: input.userVibrance,
  })
  const base: ExportColorGraphStep[] = [
    { kind: 'input-linear-prophoto' },
    {
      kind: 'raw-render-exposure',
      ev: rawRenderExposure.ev,
      multiplier: rawRenderExposure.multiplier,
    },
    {
      kind: 'user-color-balance',
      temperature: colorBalance.userTemperature,
      tint: colorBalance.userTint,
      gain: colorBalance.gain,
      operator: colorBalance.operator,
      luminanceCoefficients: colorBalance.luminanceCoefficients,
    },
    {
      kind: 'user-exposure',
      ev: tone.userExposureEv,
      multiplier: tone.userExposureMultiplier,
    },
    {
      kind: 'user-contrast',
      amount: tone.userContrast,
      factor: tone.userContrastFactor,
      pivot: tone.contrastPivot,
      operator: 'linear-prophoto-luminance-scale',
      luminanceCoefficients: tone.luminanceCoefficients,
      zeroLuminanceMode: 'return-black',
    },
    {
      kind: 'user-regional-tone',
      highlights: tone.userHighlights,
      shadows: tone.userShadows,
      whites: tone.userWhites,
      blacks: tone.userBlacks,
      operator: 'linear-prophoto-log-luminance-regions',
      pivot: tone.regionalTonePivot,
      luminanceCoefficients: tone.luminanceCoefficients,
      zeroLuminanceMode: 'return-black',
    },
    {
      kind: 'user-saturation',
      operator: 'oklab-chroma-with-skin-protection',
      saturation: satParams.userSaturation,
      vibrance: satParams.userVibrance,
      satMaxFactor: USER_SATURATION_MAX_FACTOR,
      vibMaxFactor: USER_VIBRANCE_MAX_FACTOR,
      chromaRef: VIBRANCE_CHROMA_REF,
      skinHueCenterDeg: SKIN_HUE_CENTER_DEG,
      skinHueSigmaDeg: SKIN_HUE_SIGMA_DEG,
      skinProtectStrength: SKIN_PROTECT_STRENGTH,
    },
    {
      kind: 'user-selective-color',
      bands: selectiveColorBands,
      chromaClampLow: CHROMA_CLAMP_LOW,
      chromaClampHigh: CHROMA_CLAMP_HIGH,
      workingSpace: 'oklab-via-prophoto-d65',
      operator: 'oklch-per-band-shift',
      constantsVersion: LUT_CONSTANTS_VERSION,
    },
  ]

  if (input.look === null) {
    return {
      supported: true,
      outputGamut: OUTPUT_GAMUT,
      outputTransfer: OUTPUT_TRANSFER,
      lookContract: null,
      steps: [...base, { kind: 'output-srgb' }],
    }
  }

  const {
    contract,
    operator: { size, data, domainMin, domainMax, ...declared },
  } = input.look
  const sourceGamut =
    contract.role === 'display-look' ? OUTPUT_GAMUT : 'prophoto-rgb'
  const inputMatrix =
    contract.input.gamut === sourceGamut
      ? mat3Identity()
      : getGamutMatrix(sourceGamut, contract.input.gamut)
  const {
    gamut: outputGamut,
    range: outputRange,
    transfer: outputTransfer,
  } = contract.output
  const outputMatrix =
    outputGamut === OUTPUT_GAMUT
      ? mat3Identity()
      : getGamutMatrix(outputGamut, OUTPUT_GAMUT)
  const lutSteps: ExportColorGraphStep[] = [
    {
      kind: 'gamut-to-lut-input',
      matrix: inputMatrix,
      gamut: contract.input.gamut,
    },
    {
      kind: 'encode-lut-transfer',
      transfer: contract.input.transfer,
      range: contract.input.range,
    },
    {
      kind: 'lut3d',
      size,
      data,
      domainMin,
      domainMax,
      ...(declared.kind !== 'table3d' && { parametric: declared }),
    },
  ]

  if (isHdrTransfer(outputTransfer)) {
    return {
      supported: true,
      outputGamut: OUTPUT_GAMUT,
      outputTransfer: OUTPUT_TRANSFER,
      lookContract: contract,
      steps: [
        ...base,
        ...lutSteps,
        {
          kind: 'lut-hdr-output-to-srgb',
          matrix: outputMatrix,
          transfer: outputTransfer,
          range: outputRange,
          role: contract.role,
          intensity: input.intensity,
          referenceWhiteNits: HDR_REFERENCE_WHITE_NITS,
          nominalPeakNits: HDR_NOMINAL_PEAK_NITS,
          hlgSystemGamma: HLG_SYSTEM_GAMMA,
          toneMap: HDR_TO_SDR_TONE_MAP,
        },
        { kind: 'output-srgb' },
      ],
    }
  }

  return {
    supported: true,
    outputGamut: OUTPUT_GAMUT,
    outputTransfer: OUTPUT_TRANSFER,
    lookContract: contract,
    steps: [
      ...base,
      ...lutSteps,
      {
        kind: 'lut-output-to-srgb',
        matrix: outputMatrix,
        transfer: outputTransfer,
        range: outputRange,
        role: contract.role,
        intensity: input.intensity,
      },
      { kind: 'output-srgb' },
    ],
  }
}
