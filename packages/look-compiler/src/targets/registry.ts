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

/** The one target whose artifact format these bytes are; none when no target or several claim them. */
export function artifactTarget(
  bytes: Uint8Array,
): RegisteredCompileTarget | undefined {
  const claimed = COMPILE_TARGETS.filter((target) => target.recognizes(bytes))
  return claimed.length === 1 ? claimed[0] : undefined
}

/** The target whose decoder takes this cube format as a hint. */
export function formatTarget(
  format: string,
): RegisteredCompileTarget | undefined {
  return COMPILE_TARGETS.find((target) =>
    (target.formats as readonly string[]).includes(format),
  )
}
