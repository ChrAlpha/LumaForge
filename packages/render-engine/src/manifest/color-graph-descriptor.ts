// A graph identity records the declared inputs, operators and literal
// constants. Each executor computes its own gains, factors and matrices.

import type {
  ExportColorGraphStep,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import { HSL_BAND_IDS } from '@lumaforge/luma-color-runtime'

import { canonicalizeJson } from './canonicalize'
import type { LookIdentityRecord } from './look-identity'
import {
  describeLutProfile,
  descriptorLookStep,
  lookIdentity,
} from './look-identity'
import type {
  ColorGraphDescriptor,
  ColorGraphIdentity,
} from './render-manifest'
import { COLOR_GRAPH_DESCRIPTOR_VERSION } from './render-manifest'
import { sha256Hex } from './streaming-sha256'

function describeStep(
  step: ExportColorGraphStep,
  look: LookIdentityRecord | null,
): ColorGraphDescriptor['steps'][number] {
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
      if (!look) throw new Error('The LUT step requires a look contract.')
      return descriptorLookStep(look.operator)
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
  }
}

export function describeColorGraph(
  graph: SupportedExportColorGraphDescriptor,
): ColorGraphDescriptor {
  const table = graph.steps.find((step) => step.kind === 'lut3d')
  if (graph.lookContract && !table)
    throw new Error('The look requires a LUT step.')
  const look =
    graph.lookContract && table
      ? lookIdentity({
          contract: graph.lookContract,
          operator: table.parametric
            ? {
                ...table.parametric,
                size: table.size,
                domainMin: table.domainMin,
                domainMax: table.domainMax,
                data: table.data,
              }
            : {
                kind: 'table3d',
                size: table.size,
                domainMin: table.domainMin,
                domainMax: table.domainMax,
                data: table.data,
              },
        })
      : null
  return {
    descriptor_version: COLOR_GRAPH_DESCRIPTOR_VERSION,
    output_gamut: graph.outputGamut,
    output_transfer: graph.outputTransfer,
    lut_profile: look?.contract ?? null,
    steps: graph.steps.map((step) => describeStep(step, look)),
  }
}

const TEXT_ENCODER = new TextEncoder()

export type CapturedRenderGraph = {
  readonly graph: SupportedExportColorGraphDescriptor
  readonly descriptor: ColorGraphDescriptor
}

/** Capture the graph for an executor and the declaration for its later manifest together. */
export function captureRenderGraph(
  graph: SupportedExportColorGraphDescriptor,
): CapturedRenderGraph {
  const owned: SupportedExportColorGraphDescriptor = {
    ...graph,
    lookContract: describeLutProfile(graph.lookContract),
    steps: graph.steps.map((step): ExportColorGraphStep =>
      step.kind === 'lut3d'
        ? {
            ...step,
            data: new Float32Array(step.data),
            domainMin: [...step.domainMin],
            domainMax: [...step.domainMax],
            ...(step.parametric && {
              parametric: structuredClone(step.parametric),
            }),
          }
        : structuredClone(step),
    ),
  }
  return { graph: owned, descriptor: describeColorGraph(owned) }
}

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
