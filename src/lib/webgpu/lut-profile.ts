/**
 * What the WebGPU preview draws for the selected look, and the LUT uniforms it
 * draws a LUT with.
 */

import type {
  ColorGraphIntent,
  ExportColorGraphStep,
  Look,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import {
  mat3Identity,
  mat3ToColumnMajor,
  resolveHdrGainMapSupport,
} from '@lumaforge/luma-color-runtime'
import {
  LUT_RANGE_UNIFORMS,
  LUT_ROLE_UNIFORMS,
  LUT_TRANSFER_UNIFORMS,
} from '@lumaforge/luma-color-runtime/wgsl'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'

export interface LUTPipelineProfileUniforms {
  inputToLutGamut: Float32Array
  lutOutputToDisplayGamut: Float32Array
  lutInputTransfer: number
  lutOutputTransfer: number
  lutRole: number
  lutInputRange: number
  lutOutputRange: number
}

export interface GpuPreviewLook {
  /** The look the shader draws: the selection, or no look. */
  intensity: number
  /** The LUT the shader samples; null unless a custom look is drawn. */
  lut: Look | null
  uniforms: LUTPipelineProfileUniforms
  /**
   * Whether the drawn look has the HDR rendition a gain-map export stores.
   */
  hdrRendition: boolean
}

const IDENTITY = mat3ToColumnMajor(mat3Identity())

const NO_LUT_UNIFORMS: LUTPipelineProfileUniforms = {
  inputToLutGamut: IDENTITY,
  lutOutputToDisplayGamut: IDENTITY,
  lutInputTransfer: LUT_TRANSFER_UNIFORMS.srgb,
  lutOutputTransfer: LUT_TRANSFER_UNIFORMS.srgb,
  lutRole: LUT_ROLE_UNIFORMS['display-look'],
  lutInputRange: LUT_RANGE_UNIFORMS.full,
  lutOutputRange: LUT_RANGE_UNIFORMS.full,
}

function graphStep<Kind extends ExportColorGraphStep['kind']>(
  graph: SupportedExportColorGraphDescriptor,
  ...kinds: Kind[]
): Extract<ExportColorGraphStep, { kind: Kind }> {
  const step = graph.steps.find(
    (candidate): candidate is Extract<ExportColorGraphStep, { kind: Kind }> =>
      (kinds as readonly string[]).includes(candidate.kind),
  )
  if (!step) {
    throw new Error(`A drawn LUT has no ${kinds.join(' or ')} export step.`)
  }
  return step
}

/** Whether and how the shader draws one look, apart from its strength. */
type DrawnLook = Omit<GpuPreviewLook, 'intensity'>

function resolveDrawnLook(
  intent: ColorGraphIntent,
  lut: Look | null,
): DrawnLook {
  const plan = resolvePreviewColorPlan({ intent, look: lut })
  const hdrRendition = resolveHdrGainMapSupport(plan.graph).supported
  if (!plan.look) return { lut: null, uniforms: NO_LUT_UNIFORMS, hdrRendition }
  const input = graphStep(plan.graph, 'gamut-to-lut-input')
  const encode = graphStep(plan.graph, 'encode-lut-transfer')
  const output = graphStep(
    plan.graph,
    'lut-output-to-srgb',
    'lut-hdr-output-to-srgb',
  )
  return {
    lut: plan.look,
    uniforms: {
      inputToLutGamut: mat3ToColumnMajor(input.matrix),
      lutOutputToDisplayGamut: mat3ToColumnMajor(output.matrix),
      lutInputTransfer: LUT_TRANSFER_UNIFORMS[encode.transfer],
      lutOutputTransfer: LUT_TRANSFER_UNIFORMS[output.transfer],
      lutRole: LUT_ROLE_UNIFORMS[output.role],
      lutInputRange: LUT_RANGE_UNIFORMS[encode.range],
      lutOutputRange: LUT_RANGE_UNIFORMS[output.range],
    },
    hdrRendition,
  }
}

/**
 * The shared policy decides from a look alone whether and how it is drawn;
 * validating it reads its whole table. Every slider step asks again, so a
 * look keeps its verdict. A look the policy refuses is refused on every ask.
 */
const drawnLooks = new WeakMap<Look, DrawnLook>()

/**
 * The look the WebGPU preview draws, read from the shared preview color
 * policy. A custom LUT draws only when export would run it; otherwise the
 * shader draws no look over the user's adjustments, at any strength.
 * A drawn LUT takes its gamut matrices, transfers,
 * ranges and role from the LUT steps of the export graph that runs it, and
 * is drawn at the intent's strength.
 */
export function resolveGpuPreviewLook(
  intent: ColorGraphIntent,
  lut: Look | null,
): GpuPreviewLook {
  let drawn = lut && drawnLooks.get(lut)
  if (!drawn) {
    drawn = resolveDrawnLook(intent, lut)
    if (lut) drawnLooks.set(lut, drawn)
  }
  return { ...drawn, intensity: drawn.lut ? intent.intensity : 0 }
}
