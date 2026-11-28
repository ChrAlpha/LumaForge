import type { LookAssumption } from '@lumaforge/luma-color-runtime'
import {
  hasValidLUTDomain,
  isSupportedLUTSize,
  LOOK_SIGNAL_RANGES,
  lutTableSampleCount,
  validateLookContract,
} from '@lumaforge/luma-color-runtime'

import type { LookIdentityRecord } from './look-identity'
import { fingerprintLook } from './look-identity'
import { checkLookSource } from './look-source'
import type { FieldRules, IssueReporter } from './record-validation'
import { checkRecord, isFields } from './record-validation'
import type { LookSource } from './render-manifest'

export interface LookRecord {
  readonly schema: 'lumaforge.look.v1'
  readonly look_sha256: string
  readonly identity: LookIdentityRecord
  readonly title: string
  readonly provenance: {
    readonly source: LookSource
    readonly contract_source:
      'file-metadata' | 'format-rule' | 'catalog' | 'user'
    readonly authored_for?: 'panasonic-photo-style'
    readonly assumptions: readonly LookAssumption[]
  }
}

const SIGNAL_FIELDS: FieldRules = {
  gamut: 'string',
  transfer: 'string',
  range: { oneOf: LOOK_SIGNAL_RANGES },
}

export const LOOK_CONTRACT_FIELDS: FieldRules = {
  role: 'string',
  input: { record: SIGNAL_FIELDS },
  output: { record: SIGNAL_FIELDS },
}

export const TABLE_FIELDS: FieldRules = {
  size: 'count',
  domain_min: 'vec3',
  domain_max: 'vec3',
  data_length: 'count',
  data_sha256: 'sha256',
  data_encoding: { oneOf: ['float32-le'] },
}

export function checkRecordedTable(
  table: Omit<LookIdentityRecord['operator'], 'kind'>,
  path: string,
  report: IssueReporter,
): void {
  if (!isSupportedLUTSize(table.size))
    report(`${path}.size`, 'must be a supported LUT size.')
  if (table.data_length !== lutTableSampleCount(table.size))
    report(
      `${path}.data_length`,
      'must equal the RGB sample count for the declared size.',
    )
  if (!hasValidLUTDomain(table.domain_min, table.domain_max))
    report(
      `${path}.domain_max`,
      'must exceed the domain minimum on each channel.',
    )
}

const RECORD_FIELDS: FieldRules = {
  schema: { oneOf: ['lumaforge.look.v1'] },
  look_sha256: 'sha256',
  title: 'string',
  identity: {
    record: {
      look_identity_version: 1,
      contract: { record: LOOK_CONTRACT_FIELDS },
      operator: { record: { kind: { oneOf: ['table3d'] }, ...TABLE_FIELDS } },
    },
  },
}

type ParseLookRecordResult =
  | { readonly ok: true; readonly record: LookRecord }
  | {
      readonly ok: false
      readonly issues: readonly { path: string; message: string }[]
    }

/** Read a shareable look without loading the source table. */
export function parseLookRecord(value: unknown): ParseLookRecordResult {
  const issues: { path: string; message: string }[] = []
  const report: IssueReporter = (path, message) => {
    issues.push({ path, message })
  }
  if (!isFields(value))
    return {
      ok: false,
      issues: [{ path: 'look', message: 'must be an object.' }],
    }

  const { provenance, ...fields } = value
  checkRecord(fields, RECORD_FIELDS, 'look', report)
  if (!isFields(provenance)) report('look.provenance', 'must be an object.')
  else {
    const { source, assumptions, ...rest } = provenance
    checkLookSource(source, 'look.provenance.source', report)
    checkRecord(
      rest,
      {
        ...(Object.hasOwn(rest, 'authored_for') && {
          authored_for: { oneOf: ['panasonic-photo-style'] },
        }),
        contract_source: {
          oneOf: ['file-metadata', 'format-rule', 'catalog', 'user'],
        },
      },
      'look.provenance',
      report,
    )
    if (
      !Array.isArray(assumptions) ||
      assumptions.length > 1 ||
      (assumptions.length === 1 &&
        assumptions[0] !== 'input-range-assumed-full')
    )
      report(
        'look.provenance.assumptions',
        'must be an array of supported, distinct assumptions.',
      )
  }
  if (issues.length) return { ok: false, issues }

  const record = value as unknown as LookRecord
  const { contract, operator } = record.identity
  for (const issue of validateLookContract(contract))
    report('look.identity.contract', issue.message)
  checkRecordedTable(operator, 'look.identity.operator', report)
  if (
    record.provenance.authored_for &&
    (record.provenance.source.kind !== 'file' ||
      record.provenance.source.format !== 'lumix-cube' ||
      contract.role !== 'display-look' ||
      record.provenance.contract_source !== 'user')
  )
    report(
      'look.provenance.authored_for',
      'requires a LUMIX file with a user-confirmed display contract.',
    )
  if (record.provenance.assumptions.length && contract.input.range !== 'full')
    report(
      'look.provenance.assumptions',
      'an assumed full input range requires a full effective input range.',
    )
  if (fingerprintLook(record.identity) !== record.look_sha256)
    report('look.look_sha256', 'does not match the recorded identity.')
  return issues.length ? { ok: false, issues } : { ok: true, record }
}
