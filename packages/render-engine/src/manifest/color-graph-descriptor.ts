// A graph identity records the declared inputs, operators and literal
// constants. Each executor computes its own gains, factors and matrices.

import type {
  ExportColorGraphStep,
  LUTColorProfile,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import {
  HSL_BAND_IDS,
  resolveEffectiveLUTOutputTransfer,
} from '@lumaforge/luma-color-runtime'

import { canonicalizeJson } from './canonicalize'
import type { ColorGraphIdentity } from './render-manifest'
import { createStreamingSha256, sha256Hex } from './streaming-sha256'

export const COLOR_GRAPH_DESCRIPTOR_VERSION = 3 as const

export type ColorGraphLutProfileDescriptor = {
  role: string
  input: { gamut: string; transfer: string; range: string }
  output: { gamut: string; transfer: string; range: string }
}

export type ColorGraphDescriptor = {
  descriptor_version: typeof COLOR_GRAPH_DESCRIPTOR_VERSION
  output_gamut: string
  output_transfer: string
  lut_profile: ColorGraphLutProfileDescriptor | null
  steps: unknown[]
}

/** Hash the LUT in float32-le order with a bounded encoding buffer. */
function lutTableSha256(data: Float32Array): string {
  const hash = createStreamingSha256()
  const bytes = new Uint8Array(Math.min(data.byteLength, 16 * 1024))
  const view = new DataView(bytes.buffer)
  let used = 0
  for (const value of data) {
    view.setFloat32(used, value, true)
    used += Float32Array.BYTES_PER_ELEMENT
    if (used === bytes.byteLength) {
      hash.update(bytes)
      used = 0
    }
  }
  return hash.update(bytes.subarray(0, used)).digestHex()
}

function describeStep(step: ExportColorGraphStep): object {
  const { kind } = step
  switch (kind) {
    case 'input-linear-prophoto':
    case 'output-srgb':
      return { kind }
    case 'raw-render-exposure':
    case 'user-exposure':
      return { kind, ev: step.ev }
    case 'user-color-balance':
      return {
        kind,
        temperature: step.temperature,
        tint: step.tint,
        operator: step.operator,
        luminanceCoefficients: [...step.luminanceCoefficients],
      }
    case 'user-contrast':
      return {
        kind,
        amount: step.amount,
        pivot: step.pivot,
        operator: step.operator,
        luminanceCoefficients: [...step.luminanceCoefficients],
        zeroLuminanceMode: step.zeroLuminanceMode,
      }
    case 'user-regional-tone':
      return {
        kind,
        highlights: step.highlights,
        shadows: step.shadows,
        whites: step.whites,
        blacks: step.blacks,
        operator: step.operator,
        pivot: step.pivot,
        luminanceCoefficients: [...step.luminanceCoefficients],
        zeroLuminanceMode: step.zeroLuminanceMode,
      }
    case 'user-saturation':
      return {
        kind,
        operator: step.operator,
        saturation: step.saturation,
        vibrance: step.vibrance,
        satMaxFactor: step.satMaxFactor,
        vibMaxFactor: step.vibMaxFactor,
        chromaRef: step.chromaRef,
        skinHueCenterDeg: step.skinHueCenterDeg,
        skinHueSigmaDeg: step.skinHueSigmaDeg,
        skinProtectStrength: step.skinProtectStrength,
      }
    case 'user-selective-color':
      return {
        kind,
        bands: Object.fromEntries(
          HSL_BAND_IDS.map((id) => {
            const { hue, saturation, lightness } = step.bands[id]
            return [id, { hue, saturation, lightness }]
          }),
        ),
        chromaClampLow: step.chromaClampLow,
        chromaClampHigh: step.chromaClampHigh,
        workingSpace: step.workingSpace,
        operator: step.operator,
        constantsVersion: step.constantsVersion,
      }
    case 'gamut-to-lut-input':
      return { kind, gamut: step.gamut }
    case 'encode-lut-transfer':
      return { kind, transfer: step.transfer, range: step.range }
    case 'lut3d':
      return {
        kind,
        size: step.size,
        domain_min: [...step.domainMin],
        domain_max: [...step.domainMax],
        data_length: step.data.length,
        data_sha256: lutTableSha256(step.data),
        data_encoding: 'float32-le',
      }
    case 'lut-output-to-srgb':
      return {
        kind,
        transfer: step.transfer,
        range: step.range,
        role: step.role,
        intensity: step.intensity,
      }
    case 'lut-hdr-output-to-srgb':
      return {
        kind,
        transfer: step.transfer,
        range: step.range,
        role: step.role,
        intensity: step.intensity,
        referenceWhiteNits: step.referenceWhiteNits,
        nominalPeakNits: step.nominalPeakNits,
        hlgSystemGamma: step.hlgSystemGamma,
        toneMap: step.toneMap,
      }
    case 'builtin-style':
      return { kind, preset: step.preset, intensity: step.intensity }
  }
}

export function describeLutProfile(
  profile: LUTColorProfile | null,
): ColorGraphLutProfileDescriptor | null {
  if (!profile) return null
  const outputTransfer = resolveEffectiveLUTOutputTransfer(profile) ?? 'unknown'
  return {
    role: profile.role,
    input: {
      gamut: profile.inputGamut,
      transfer: profile.inputTransfer,
      // The row processor only special-cases 'legal'; unspecified or unknown
      // input ranges render as full, so the descriptor records that value.
      range: profile.inputRange === 'legal' ? 'legal' : 'full',
    },
    output: {
      gamut: profile.outputGamut ?? profile.inputGamut,
      transfer: outputTransfer,
      range: profile.outputRange ?? 'full',
    },
  }
}

export function describeColorGraph(
  graph: SupportedExportColorGraphDescriptor,
): ColorGraphDescriptor {
  return {
    descriptor_version: COLOR_GRAPH_DESCRIPTOR_VERSION,
    output_gamut: graph.outputGamut,
    output_transfer: graph.outputTransfer,
    lut_profile: describeLutProfile(graph.lutProfile),
    steps: graph.steps.map(describeStep),
  }
}

const TEXT_ENCODER = new TextEncoder()

export function fingerprintColorGraph(
  descriptor: ColorGraphDescriptor,
): string {
  return sha256Hex(TEXT_ENCODER.encode(canonicalizeJson(descriptor)))
}

export function colorGraphIdentity(
  graph: SupportedExportColorGraphDescriptor,
): ColorGraphIdentity {
  const descriptor = describeColorGraph(graph)
  return { fingerprint: fingerprintColorGraph(descriptor), descriptor }
}
