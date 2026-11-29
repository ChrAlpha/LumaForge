import type { ColorGraphIntent, Look } from '@lumaforge/luma-color-runtime'
import { isSelectiveColorNeutral } from '@lumaforge/luma-color-runtime'
import { LUT_TRANSFER_UNIFORMS } from '@lumaforge/luma-color-runtime/wgsl'

import { resolveGpuPreviewLook } from './lut-profile'

export interface ShaderSpecialization {
  readonly useLut: boolean
  readonly selectiveColorActive: boolean
  readonly saturationActive: boolean
  readonly vibranceActive: boolean
  readonly lutRole?: number
  readonly lutInputTransfer?: number
  readonly lutOutputTransfer?: number
  readonly lutInputRange?: number
  readonly lutOutputRange?: number
}

// Only feature and resolved contract identifiers key shader variants.
// Numeric slider values, LUT texels, gamut matrices and domains remain dynamic.
export const MAX_CACHED_SHADER_SPECIALIZATIONS = 32
export const MAX_QUEUED_SHADER_SPECIALIZATIONS = 32
export const MAX_PARALLEL_SHADER_COMPILATIONS = 2
export const WEBGPU_SPECIALIZATION_BUSY = 'WEBGPU_SPECIALIZATION_BUSY'

const MAX_TRANSFER_ID = Math.max(...Object.values(LUT_TRANSFER_UNIFORMS))

const boundedId = (value: number | undefined, maximum: number) =>
  value !== undefined &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= maximum
    ? value
    : undefined

export function normalizeShaderSpecialization(
  value: ShaderSpecialization,
): ShaderSpecialization {
  const useLut = value.useLut === true
  return Object.freeze({
    useLut,
    selectiveColorActive: value.selectiveColorActive === true,
    saturationActive: value.saturationActive === true,
    vibranceActive: value.vibranceActive === true,
    ...(useLut
      ? {
          lutRole: boundedId(value.lutRole, 3),
          lutInputTransfer: boundedId(value.lutInputTransfer, MAX_TRANSFER_ID),
          lutOutputTransfer: boundedId(
            value.lutOutputTransfer,
            MAX_TRANSFER_ID,
          ),
          lutInputRange: boundedId(value.lutInputRange, 2),
          lutOutputRange: boundedId(value.lutOutputRange, 2),
        }
      : {}),
  })
}

export function getShaderSpecialization(
  params: ColorGraphIntent,
  lut: Look | null,
): ShaderSpecialization {
  // Key the variant on the look the shader draws, as the uniforms do.
  const { lut: drawnLut, uniforms: resolved } = resolveGpuPreviewLook(
    params,
    lut,
  )
  return normalizeShaderSpecialization({
    useLut: drawnLut !== null,
    selectiveColorActive: !isSelectiveColorNeutral(params.selectiveColor),
    lutRole: resolved.lutRole,
    lutInputTransfer: resolved.lutInputTransfer,
    lutOutputTransfer: resolved.lutOutputTransfer,
    lutInputRange: resolved.lutInputRange,
    lutOutputRange: resolved.lutOutputRange,
    // Match the actual f32 upload. Signed zero and values rounded to zero take
    // the existing neutral bypass; nonfinite values stay dynamic, not hidden.
    saturationActive: Math.fround(params.userSaturation) !== 0,
    vibranceActive: Math.fround(params.userVibrance) !== 0,
  })
}

export function getShaderSpecializationKey(
  value?: ShaderSpecialization,
): string {
  if (!value) return 'generic'
  const normalized = normalizeShaderSpecialization(value)
  const base = `${Number(normalized.selectiveColorActive)}:${Number(normalized.saturationActive)}:${Number(normalized.vibranceActive)}`
  if (normalized.useLut)
    return `${base}:lut:${[normalized.lutRole, normalized.lutInputTransfer, normalized.lutOutputTransfer, normalized.lutInputRange, normalized.lutOutputRange].map((value) => value ?? '*').join(':')}`
  return base
}

export function specializeProcessShader(
  code: string,
  value: ShaderSpecialization,
): string {
  const normalized = normalizeShaderSpecialization(value)
  let result = code
    .replaceAll('params.useLut', normalized.useLut ? '1' : '0')
    .replaceAll(
      'params.selectiveColorActive',
      normalized.selectiveColorActive ? '1' : '0',
    )
  if (!normalized.saturationActive)
    result = result.replaceAll('params.userSaturation', '0.0')
  if (!normalized.vibranceActive)
    result = result.replaceAll('params.userVibrance', '0.0')
  for (const field of [
    'lutRole',
    'lutInputTransfer',
    'lutOutputTransfer',
    'lutInputRange',
    'lutOutputRange',
  ] as const) {
    const constant = normalized[field]
    if (constant !== undefined)
      result = result.replaceAll(`params.${field}`, String(constant))
  }
  return result
}
