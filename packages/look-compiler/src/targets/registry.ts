import type { CompileTarget } from '../compile'
import { adobeRgbTableXmp } from './adobe-rgbtable-xmp'
import { panasonicLumixCube } from './panasonic-lumix'

/** A compile target of any parameter and interpolation type. */
export type AnyCompileTarget = CompileTarget<any, any>

/** The targets the compiler implements, in the order capabilities list them. */
export const COMPILE_TARGETS = [panasonicLumixCube, adobeRgbTableXmp] as const

export type RegisteredCompileTarget = (typeof COMPILE_TARGETS)[number]

export function compileTargetById(
  id: string,
): RegisteredCompileTarget | undefined {
  return COMPILE_TARGETS.find((target) => target.id === id)
}

/** The target whose artifact format these bytes are, if any. */
export function artifactTarget(
  bytes: Uint8Array,
): RegisteredCompileTarget | undefined {
  return COMPILE_TARGETS.find((target) => target.recognizes(bytes))
}
