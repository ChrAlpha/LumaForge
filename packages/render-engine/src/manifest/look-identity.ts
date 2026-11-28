import type {
  Look,
  LookContract,
  LookSignal,
  TableLookOperator,
} from '@lumaforge/luma-color-runtime'

import { canonicalizeJson } from './canonicalize'
import type {
  ColorGraphDescriptor,
  DescriptorTableStep,
} from './render-manifest'
import { createStreamingSha256, sha256Hex } from './streaming-sha256'

export interface LookIdentityRecord {
  readonly look_identity_version: 1
  readonly contract: LookContract
  readonly operator: Omit<DescriptorTableStep, 'kind'> & {
    readonly kind: 'table3d'
  }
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

function describeSignal({ gamut, transfer, range }: LookSignal): LookSignal {
  return { gamut, transfer, range }
}

/** Copy the declared identifiers that descriptor v3 hashes. */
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

/** The projection of declared look data shared with the v3 color graph. */
export function lookIdentity({ contract, operator }: Look): LookIdentityRecord {
  return {
    look_identity_version: 1,
    contract: describeLutProfile(contract),
    operator: {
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

/** Recover the record from a written or verified descriptor, without its table bytes. */
export function lookIdentityFromDescriptor(
  descriptor: ColorGraphDescriptor,
): LookIdentityRecord | null {
  if (descriptor.lut_profile === null) return null
  const step = descriptor.steps.find((step) => step.kind === 'lut3d')
  if (!step) throw new Error('The look descriptor is missing its lut3d step.')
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

/** An owned copy of a confirmed look. Executors borrow its samples read-only. */
export class IdentifiedLook implements Look {
  readonly contract: LookContract
  readonly operator: TableLookOperator
  readonly lookSha256: string
  readonly #record: LookIdentityRecord

  constructor(look: Look) {
    const data = new Float32Array(look.operator.data)
    const record = lookIdentity({
      contract: look.contract,
      operator: { ...look.operator, data },
    })
    Object.freeze(record.contract.input)
    Object.freeze(record.contract.output)
    this.contract = Object.freeze(record.contract)
    this.operator = Object.freeze({
      kind: record.operator.kind,
      size: record.operator.size,
      domainMin: Object.freeze(record.operator.domain_min),
      domainMax: Object.freeze(record.operator.domain_max),
      data,
    })
    Object.freeze(record.operator)
    this.#record = Object.freeze(record)
    this.lookSha256 = fingerprintLook(record)
    Object.freeze(this)
  }

  /** Only the graph using this owner's table and declaration can reuse its digest. */
  recordFor(
    contract: LookContract | null,
    table: Omit<TableLookOperator, 'kind'> | undefined,
  ): LookIdentityRecord {
    const operator = this.operator
    if (
      contract !== this.contract ||
      !table ||
      table.data !== operator.data ||
      table.size !== operator.size ||
      table.domainMin !== operator.domainMin ||
      table.domainMax !== operator.domainMax
    ) {
      throw new Error('The graph does not use the identified look.')
    }
    return this.#record
  }
}
