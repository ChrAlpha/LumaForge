import type {
  Look,
  LookContract,
  LookOperator,
  LookSignal,
  RecipeRbfParams,
} from '@lumaforge/luma-color-runtime'
import { ownRecipeParams } from '@lumaforge/luma-color-runtime'

import { canonicalizeJson } from './canonicalize'
import type {
  ColorGraphDescriptor,
  DescriptorLookStep,
  DescriptorRecipeStep,
  DescriptorTableStep,
} from './render-manifest'
import { createStreamingSha256, sha256Hex } from './streaming-sha256'

/**
 * A look's declared operator: a table by its float32 digest, or a parametric
 * operator by its parameters, whose bake executors recompute.
 */
export type TableIdentityOperator = Omit<DescriptorTableStep, 'kind'> & {
  readonly kind: 'table3d'
}
export type RecipeIdentityOperator = Omit<
  DescriptorRecipeStep,
  'kind' | 'operator'
> & { readonly kind: 'recipe-rbf' }
export type LookIdentityOperator =
  TableIdentityOperator | RecipeIdentityOperator

export interface LookIdentityRecord {
  readonly look_identity_version: 1
  readonly contract: LookContract
  readonly operator: LookIdentityOperator
}

/** A Float32Array's own bytes are its float32-le encoding on this host. */
const LITTLE_ENDIAN = new Uint8Array(Float32Array.of(1).buffer)[3] === 0x3F

/**
 * Hash the LUT in float32-le order: its own bytes on a little-endian host,
 * which hold each finite sample exactly as the encoder writes it, and a
 * bounded encoding buffer elsewhere.
 */
function lutTableSha256(data: Float32Array): string {
  if (LITTLE_ENDIAN) {
    return sha256Hex(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    )
  }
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

function describeSignal({ gamut, transfer, range }: LookSignal): LookSignal {
  return { gamut, transfer, range }
}

/** Copy the declared identifiers that the color graph descriptor hashes. */
export function describeLutProfile(contract: LookContract): LookContract
export function describeLutProfile(
  contract: LookContract | null,
): LookContract | null
export function describeLutProfile(
  contract: LookContract | null,
): LookContract | null {
  if (!contract) return null
  return {
    role: contract.role,
    input: describeSignal(contract.input),
    output: describeSignal(contract.output),
  }
}

function describeRecipeParams(
  params: RecipeRbfParams,
): DescriptorRecipeStep['params'] {
  return {
    control_points: params.controlPoints.map(({ source, target }) => ({
      source: [source[0], source[1], source[2]],
      target: [target[0], target[1], target[2]],
    })),
  }
}

/** The projection of declared look data shared with the color graph. */
export function lookIdentity({ contract, operator }: Look): LookIdentityRecord {
  return {
    look_identity_version: 1,
    contract: describeLutProfile(contract),
    operator:
      operator.kind === 'recipe-rbf'
        ? {
            kind: operator.kind,
            operator_version: operator.operatorVersion,
            size: operator.size,
            params: describeRecipeParams(operator.params),
          }
        : {
            kind: operator.kind,
            size: operator.size,
            domain_min: [...operator.domainMin],
            domain_max: [...operator.domainMax],
            data_length: operator.data.length,
            data_encoding: 'float32-le',
            data_sha256: lutTableSha256(operator.data),
          },
  }
}

/** The descriptor's lut3d step for a look's declared operator. */
export function descriptorLookStep(
  operator: LookIdentityOperator,
): DescriptorLookStep {
  if (operator.kind === 'table3d') return { ...operator, kind: 'lut3d' }
  const { kind, ...declared } = operator
  return { ...declared, kind: 'lut3d', operator: kind }
}

/** Recover the record from a written or verified descriptor, without its table bytes. */
export function lookIdentityFromDescriptor(
  descriptor: ColorGraphDescriptor,
): LookIdentityRecord | null {
  if (descriptor.lut_profile === null) return null
  const step = descriptor.steps.find(
    (step): step is DescriptorLookStep => step.kind === 'lut3d',
  )
  if (!step) throw new Error('The look descriptor is missing its lut3d step.')
  if ('operator' in step) {
    const { operator, ...declared } = step
    return {
      look_identity_version: 1,
      contract: descriptor.lut_profile,
      operator: { ...declared, kind: operator },
    }
  }
  return {
    look_identity_version: 1,
    contract: descriptor.lut_profile,
    operator: { ...step, kind: 'table3d' },
  }
}

const encoder = new TextEncoder()

export function fingerprintLook(record: LookIdentityRecord): string {
  return sha256Hex(encoder.encode(canonicalizeJson(record)))
}

/** The look in a captured render descriptor, including a plain render's null look. */
export function lookSha256FromDescriptor(
  descriptor: ColorGraphDescriptor,
): string | null {
  const record = lookIdentityFromDescriptor(descriptor)
  return record && fingerprintLook(record)
}

/** The browser's owned copy of a confirmed look and its identity at acquisition. */
export class IdentifiedLook implements Look {
  readonly contract: LookContract
  readonly operator: LookOperator
  readonly lookSha256: string

  constructor(look: Look) {
    const source = look.operator
    const domain = {
      domainMin: Object.freeze([...source.domainMin]) as [
        number,
        number,
        number,
      ],
      domainMax: Object.freeze([...source.domainMax]) as [
        number,
        number,
        number,
      ],
    }
    const data = new Float32Array(source.data)
    const operator: LookOperator = Object.freeze(
      source.kind === 'recipe-rbf'
        ? {
            kind: source.kind,
            operatorVersion: source.operatorVersion,
            params: ownRecipeParams(source.params),
            size: source.size,
            ...domain,
            data,
          }
        : { kind: source.kind, size: source.size, ...domain, data },
    )
    const record = lookIdentity({ contract: look.contract, operator })
    Object.freeze(record.contract.input)
    Object.freeze(record.contract.output)
    this.contract = Object.freeze(record.contract)
    this.operator = operator
    this.lookSha256 = fingerprintLook(record)
    Object.freeze(this)
  }
}
