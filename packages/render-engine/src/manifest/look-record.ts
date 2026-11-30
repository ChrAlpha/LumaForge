import type {
  LookAssumption,
  LookContract,
} from '@lumaforge/luma-color-runtime'
import {
  adobeRgbTableSpace,
  DISPLAY_BASE_RENDERING,
  hasValidLUTDomain,
  isRecipeLookContract,
  isSupportedLUTSize,
  LOOK_SIGNAL_RANGES,
  lutTableSampleCount,
  RECIPE_RBF_MAX_POINTS,
  RECIPE_RBF_VERSION,
  validateLookContract,
} from '@lumaforge/luma-color-runtime'

import type {
  LookIdentityRecord,
  RecipeIdentityOperator,
  TableIdentityOperator,
} from './look-identity'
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
    readonly authored_for?: 'panasonic-photo-style' | 'adobe-camera-raw'
    readonly base_rendering?: typeof DISPLAY_BASE_RENDERING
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
  table: Omit<TableIdentityOperator, 'kind'>,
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

/** A recipe's declared operator: its version, grid size and control points. */
export const RECIPE_FIELDS: FieldRules = {
  operator_version: RECIPE_RBF_VERSION,
  size: 'count',
  params: {
    record: {
      control_points: {
        list: { record: { source: 'unit-vec3', target: 'unit-vec3' } },
        max: RECIPE_RBF_MAX_POINTS,
      },
    },
  },
}

export function checkRecordedRecipe(
  recipe: Omit<RecipeIdentityOperator, 'kind'>,
  contract: LookContract,
  path: string,
  report: IssueReporter,
): void {
  if (!isSupportedLUTSize(recipe.size))
    report(`${path}.size`, 'must be a supported LUT size.')
  if (!isRecipeLookContract(contract))
    report(path, 'a recipe look maps display sRGB to display sRGB.')
}

const RECORD_FIELDS: FieldRules = {
  schema: { oneOf: ['lumaforge.look.v1'] },
  look_sha256: 'sha256',
  title: 'string',
  identity: {
    record: {
      look_identity_version: 1,
      contract: { record: LOOK_CONTRACT_FIELDS },
      operator: {
        variant: 'kind',
        records: {
          table3d: { kind: { oneOf: ['table3d'] }, ...TABLE_FIELDS },
          'recipe-rbf': { kind: { oneOf: ['recipe-rbf'] }, ...RECIPE_FIELDS },
        },
      },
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

  const { provenance: rawProvenance, ...fields } = value
  checkRecord(fields, RECORD_FIELDS, 'look', report)
  if (!isFields(rawProvenance)) report('look.provenance', 'must be an object.')
  else {
    const { source, assumptions, ...rest } = rawProvenance
    checkLookSource(source, 'look.provenance.source', report)
    checkRecord(
      rest,
      {
        ...(Object.hasOwn(rest, 'authored_for') && {
          authored_for: {
            oneOf: ['panasonic-photo-style', 'adobe-camera-raw'],
          },
        }),
        ...(Object.hasOwn(rest, 'base_rendering') && {
          base_rendering: { oneOf: [DISPLAY_BASE_RENDERING] },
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
  if (operator.kind === 'recipe-rbf')
    checkRecordedRecipe(operator, contract, 'look.identity.operator', report)
  else checkRecordedTable(operator, 'look.identity.operator', report)
  const recipe =
    record.provenance.source.kind === 'file' &&
    record.provenance.source.format === 'recipe'
  if (recipe !== (operator.kind === 'recipe-rbf'))
    report(
      'look.identity.operator.kind',
      recipe
        ? 'a recipe source records a recipe-rbf operator.'
        : 'a recipe-rbf operator requires a recipe source.',
    )
  if (
    recipe &&
    (record.provenance.contract_source !== 'format-rule' ||
      record.provenance.assumptions.length)
  )
    report(
      'look.provenance',
      'a recipe source requires the recipe format rule and no assumptions.',
    )
  if (
    record.provenance.authored_for === 'panasonic-photo-style' &&
    (record.provenance.source.kind !== 'file' ||
      record.provenance.source.format !== 'lumix-cube' ||
      contract.role !== 'display-look' ||
      record.provenance.contract_source !== 'user')
  )
    report(
      'look.provenance.authored_for',
      'requires a LUMIX file with a user-confirmed display contract.',
    )
  const { provenance } = record
  const adobe =
    provenance.source.kind === 'file' &&
    provenance.source.format === 'adobe-xmp'
  if (adobe) {
    if (
      provenance.authored_for !== 'adobe-camera-raw' ||
      provenance.base_rendering !== DISPLAY_BASE_RENDERING ||
      provenance.contract_source !== 'format-rule' ||
      provenance.assumptions.length
    )
      report(
        'look.provenance',
        'an Adobe XMP source requires the Camera Raw format rule, LumaForge base rendering and no assumptions.',
      )
    if (contract.role !== 'display-look')
      report(
        'look.identity.contract.role',
        'an Adobe RGBTable requires the display-look role.',
      )
    if (contract.input.range !== 'full' || contract.output.range !== 'full')
      report(
        'look.identity.contract',
        'an Adobe RGBTable requires full input and output ranges.',
      )
    if (
      contract.input.gamut !== contract.output.gamut ||
      contract.input.transfer !== contract.output.transfer
    )
      report(
        'look.identity.contract.output',
        'an Adobe RGBTable has the same input and output signal.',
      )
    if (!adobeRgbTableSpace(contract.input))
      report(
        'look.identity.contract.input',
        `Adobe RGBTable cannot represent ${contract.input.gamut} / ${contract.input.transfer}.`,
      )
    if (
      operator.kind === 'table3d' &&
      operator.domain_min.some((value) => value !== 0)
    )
      report(
        'look.identity.operator.domain_min',
        'an Adobe RGBTable domain starts at 0 on each channel.',
      )
    if (
      operator.kind === 'table3d' &&
      operator.domain_max.some((value) => value !== 1)
    )
      report(
        'look.identity.operator.domain_max',
        'an Adobe RGBTable domain ends at 1 on each channel.',
      )
  } else if (
    provenance.authored_for === 'adobe-camera-raw' ||
    provenance.base_rendering !== undefined
  ) {
    report(
      'look.provenance',
      'Adobe profile provenance requires an Adobe XMP file source.',
    )
  }
  if (record.provenance.assumptions.length && contract.input.range !== 'full')
    report(
      'look.provenance.assumptions',
      'an assumed full input range requires a full effective input range.',
    )
  if (fingerprintLook(record.identity) !== record.look_sha256)
    report('look.look_sha256', 'does not match the recorded identity.')
  return issues.length ? { ok: false, issues } : { ok: true, record }
}
