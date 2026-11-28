// Structural reader for a parsed `RenderManifest` v2.
//
// A valid `manifest_sha256` only proves the content is what its writer
// sealed; anyone can seal malformed content. Readers that act on a manifest
// first verify the hash over the complete object exactly as given, then
// check every section they could execute against the shape the current
// writers record before treating the object as a `RenderManifest`.
//
// Rules:
//   - Nothing is coerced, clamped or defaulted. A string where a number
//     belongs, a non-finite number, a fractional dimension or `null` in an
//     optional field is refused; the manifest is returned exactly as given.
//   - Everything a replay executes must be recorded the way the current
//     writers record it: a current color-graph descriptor with its step
//     structure and fingerprint, complete tone, color balance and saturation
//     sections, the look strength, and the RAW render exposure with its
//     provenance. A record an earlier writer sealed without one of these is
//     refused, never completed.
//   - Selective color is either omitted (neutral) or recorded as all eight
//     bands with all three axes; a geometry is recorded only when one was
//     applied. Calibration is recorded as `null` or as a catalog identity.
//   - The executable sections are closed: a field the current writers never
//     record there is refused. Elsewhere, fields this reader does not know
//     are left alone: the hash already covers them.
//   - Value ranges of the user color params are not checked here; replaying
//     readers hold those to their own params schema.

import { RAW_RENDER_EXPOSURE_SOURCES } from '@lumaforge/luma-color-runtime'

import { invertMatrix, isMatrix3 } from '../export/geometry/matrix'
import { computeManifestSha256 } from './canonicalize'
import type { FieldRules, Fields } from './color-graph-validation'
import {
  checkColorGraphIdentity,
  checkRecord,
  describeValue,
  HSL_BANDS,
  isFields,
  SHA256_HEX,
} from './color-graph-validation'
import { OUTPUT_HDR_GAIN_MAP } from './hdr-gain-map-identity'
import { fingerprintLook, lookIdentityFromDescriptor } from './look-identity'
import type { ColorGraphDescriptor, RenderManifest } from './render-manifest'

export interface RenderManifestIssue {
  /** Dotted path of the offending field; `manifest` for the whole value. */
  readonly path: string
  readonly message: string
}

export type ParseRenderManifestResult =
  | { readonly ok: true; readonly manifest: RenderManifest }
  | { readonly ok: false; readonly issues: readonly RenderManifestIssue[] }

const ISO_8601_UTC_OR_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

const MANIFEST_KINDS = ['preview', 'candidate', 'export']
const POLICY_KINDS = [
  'preview-quick',
  'preview-bounded-hq',
  'candidate',
  'export-full',
]
const NATIVE_VARIANTS = ['desktop', 'low-memory']
const ENVIRONMENT_VERSIONS = [
  'render_engine',
  'luma_color_runtime',
  'luma_raw_runtime',
  'luma_jpeg_runtime',
] as const

class IssueList {
  readonly issues: RenderManifestIssue[] = []

  /** Records one issue; usable as an `IssueReporter`. */
  readonly add = (path: string, message: string): void => {
    this.issues.push({ path, message })
  }

  /** The field as an object, or `null` after recording why it is not one. */
  section(parent: Fields, key: string, path: string): Fields | null {
    const value = parent[key]
    if (isFields(value)) return value
    this.add(path, `must be an object, got ${describeValue(value)}.`)
    return null
  }

  /** Like `section`, but `null` reads as recorded-none. */
  nullableSection(parent: Fields, key: string, path: string): Fields | null {
    const value = parent[key]
    if (value === null || isFields(value)) return value
    this.add(path, `must be null or an object, got ${describeValue(value)}.`)
    return null
  }

  /** Like `section`, but an absent field is fine. */
  optionalSection(parent: Fields, key: string, path: string): Fields | null {
    return Object.hasOwn(parent, key) ? this.section(parent, key, path) : null
  }

  string(parent: Fields, key: string, path: string): void {
    const value = parent[key]
    if (typeof value !== 'string') {
      this.add(path, `must be a string, got ${describeValue(value)}.`)
    }
  }

  sha256(parent: Fields, key: string, path: string): void {
    const value = parent[key]
    if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
      this.add(
        path,
        `must be a lowercase hex SHA-256, got ${describeValue(value)}.`,
      )
    }
  }

  oneOf(
    parent: Fields,
    key: string,
    path: string,
    allowed: readonly string[],
  ): boolean {
    const value = parent[key]
    if (typeof value === 'string' && allowed.includes(value)) return true
    this.add(
      path,
      `must be one of ${allowed.map((item) => `"${item}"`).join(', ')}, got ${describeValue(value)}.`,
    )
    return false
  }

  finite(parent: Fields, key: string, path: string): void {
    const value = parent[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.add(path, `must be a finite number, got ${describeValue(value)}.`)
    }
  }

  integer(
    parent: Fields,
    key: string,
    path: string,
    min: number,
    max = Number.MAX_SAFE_INTEGER,
  ): void {
    const value = parent[key]
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    ) {
      const range =
        max === Number.MAX_SAFE_INTEGER ? `>= ${min}` : `in ${min}..${max}`
      this.add(
        path,
        `must be an integer ${range}, got ${describeValue(value)}.`,
      )
    }
  }

  boolean(parent: Fields, key: string, path: string): void {
    const value = parent[key]
    if (typeof value !== 'boolean') {
      this.add(path, `must be a boolean, got ${describeValue(value)}.`)
    }
  }

  dimensions(parent: Fields, key: string, path: string): void {
    const dims = this.section(parent, key, path)
    if (!dims) return
    this.integer(dims, 'width', `${path}.width`, 1)
    this.integer(dims, 'height', `${path}.height`, 1)
  }
}

function checkSourceRaw(list: IssueList, manifest: Fields): void {
  const source = list.section(manifest, 'source_raw', 'source_raw')
  if (!source) return
  list.sha256(source, 'sha256', 'source_raw.sha256')
  list.integer(source, 'byte_size', 'source_raw.byte_size', 0)
  list.string(source, 'filename', 'source_raw.filename')
  list.dimensions(source, 'decoded_dimensions', 'source_raw.decoded_dimensions')
}

function checkCalibration(list: IssueList, manifest: Fields): void {
  const calibration = list.nullableSection(
    manifest,
    'calibration',
    'calibration',
  )
  if (!calibration) return
  if (!list.oneOf(calibration, 'kind', 'calibration.kind', ['catalog'])) return
  for (const key of ['catalog_id', 'profile_id', 'schema_version']) {
    list.string(calibration, key, `calibration.${key}`)
  }
  list.sha256(calibration, 'dcp_params_sha256', 'calibration.dcp_params_sha256')
  const neutral = calibration.white_neutral
  if (
    !Array.isArray(neutral) ||
    neutral.length !== 3 ||
    !neutral.every(
      (entry) => typeof entry === 'number' && Number.isFinite(entry),
    )
  ) {
    list.add(
      'calibration.white_neutral',
      'must be an array of three finite numbers.',
    )
  }
  list.finite(calibration, 'alpha', 'calibration.alpha')
  list.boolean(calibration, 'converged', 'calibration.converged')
}

const LOOK_SOURCE_FIELDS = {
  file: {
    kind: { oneOf: ['file'] },
    format: { oneOf: ['cube'] },
    filename: 'basename',
    sha256: 'sha256',
  },
  catalog: {
    kind: { oneOf: ['catalog'] },
    catalog_url: 'nullable-url',
    entry_url: 'url',
    entry_id: 'string',
    entry_version: 'string',
    asset_sha256: 'sha256',
    license: 'string',
  },
} satisfies Record<string, FieldRules>

function checkLook(
  list: IssueList,
  manifest: Fields,
  descriptor: ColorGraphDescriptor | null,
): void {
  const look = list.nullableSection(manifest, 'look', 'look')
  if (descriptor && (manifest.look === null || look)) {
    const record = lookIdentityFromDescriptor(descriptor)
    if ((record === null) !== (look === null)) {
      list.add(
        'look',
        'must be present exactly when the descriptor records a LUT profile.',
      )
    } else if (record && look && look.look_sha256 !== fingerprintLook(record)) {
      list.add(
        'look.look_sha256',
        'does not match the look in the recorded descriptor.',
      )
    }
  }
  if (!look) return
  const { source, ...identity } = look
  checkRecord(identity, { look_sha256: 'sha256' }, 'look', list.add)
  if (!isFields(source)) {
    list.add('look.source', `must be an object, got ${describeValue(source)}.`)
  } else if (source.kind === 'file' || source.kind === 'catalog') {
    checkRecord(
      source,
      LOOK_SOURCE_FIELDS[source.kind],
      'look.source',
      list.add,
    )
  } else {
    list.add('look.source.kind', 'must be "file" or "catalog".')
  }
}

/** The executable color sections, each recorded complete. */
const COLOR_SECTIONS: Readonly<Record<string, FieldRules>> = {
  tone_curve: {
    highlights: 'number',
    shadows: 'number',
    whites: 'number',
    blacks: 'number',
    contrast: 'number',
  },
  color_balance: { temperature: 'number', tint: 'number' },
  saturation: { saturation: 'number', vibrance: 'number' },
}

function checkGeometry(list: IssueList, params: Fields): void {
  const path = 'render_params.geometry'
  const geometry = list.optionalSection(params, 'geometry', path)
  if (!geometry) return
  if (!isMatrix3(geometry.matrix)) {
    list.add(`${path}.matrix`, 'must be an array of nine finite numbers.')
  } else if (!invertMatrix(geometry.matrix)) {
    list.add(`${path}.matrix`, 'must be invertible.')
  }
  list.boolean(geometry, 'constrain_crop', `${path}.constrain_crop`)
  list.dimensions(geometry, 'output', `${path}.output`)
}

function checkRenderParams(list: IssueList, manifest: Fields): void {
  const params = list.section(manifest, 'render_params', 'render_params')
  if (!params) return
  list.finite(params, 'exposure_ev', 'render_params.exposure_ev')
  for (const [key, rules] of Object.entries(COLOR_SECTIONS)) {
    checkRecord(params[key], rules, `render_params.${key}`, list.add)
  }
  if (Object.hasOwn(params, 'selective_color')) {
    checkRecord(
      params.selective_color,
      HSL_BANDS,
      'render_params.selective_color',
      list.add,
    )
  }
  list.finite(params, 'intensity', 'render_params.intensity')
  list.finite(
    params,
    'raw_render_exposure_ev',
    'render_params.raw_render_exposure_ev',
  )
  list.oneOf(
    params,
    'raw_render_exposure_source',
    'render_params.raw_render_exposure_source',
    RAW_RENDER_EXPOSURE_SOURCES,
  )
  checkGeometry(list, params)
}

function checkPolicy(list: IssueList, manifest: Fields): void {
  const policy = list.section(manifest, 'policy', 'policy')
  if (!policy) return
  list.oneOf(policy, 'kind', 'policy.kind', POLICY_KINDS)
  list.integer(policy, 'row_slice', 'policy.row_slice', 1)
  list.integer(policy, 'concurrency', 'policy.concurrency', 1)
  if (Object.hasOwn(policy, 'max_pixels')) {
    list.integer(policy, 'max_pixels', 'policy.max_pixels', 1)
  }
}

function checkEnvironment(list: IssueList, manifest: Fields): void {
  const environment = list.section(manifest, 'environment', 'environment')
  if (!environment) return
  for (const key of ENVIRONMENT_VERSIONS) {
    list.string(environment, key, `environment.${key}`)
  }
  const native = list.section(
    environment,
    'native_artifacts',
    'environment.native_artifacts',
  )
  if (!native) return
  list.string(native, 'build_id', 'environment.native_artifacts.build_id')
  list.oneOf(
    native,
    'variant',
    'environment.native_artifacts.variant',
    NATIVE_VARIANTS,
  )
}

function checkOutput(list: IssueList, manifest: Fields): void {
  const output = list.section(manifest, 'output', 'output')
  if (!output) return
  list.oneOf(output, 'format', 'output.format', ['jpeg'])
  list.dimensions(output, 'dimensions', 'output.dimensions')
  list.oneOf(output, 'color_space', 'output.color_space', ['srgb'])
  list.integer(output, 'quality', 'output.quality', 1, 100)
  list.string(output, 'filename', 'output.filename')
  list.sha256(output, 'sha256', 'output.sha256')
  const gainMap = list.optionalSection(
    output,
    'hdr_gain_map',
    'output.hdr_gain_map',
  )
  if (gainMap) checkHdrGainMap(list, gainMap, manifest.kind)
}

/**
 * Only an export carries a gain map, and only the one the current writers
 * record: a replay re-renders it from these values, so another set would be
 * reproduced as a different file.
 */
function checkHdrGainMap(list: IssueList, gainMap: Fields, kind: unknown) {
  if (kind !== 'export') {
    list.add('output.hdr_gain_map', 'is recorded only on export manifests.')
  }
  const expected: Fields = { ...OUTPUT_HDR_GAIN_MAP }
  for (const [key, value] of Object.entries(expected)) {
    if (gainMap[key] !== value) {
      list.add(
        `output.hdr_gain_map.${key}`,
        `must be ${JSON.stringify(value)}, got ${describeValue(gainMap[key])}.`,
      )
    }
  }
  for (const key of Object.keys(gainMap)) {
    if (!Object.hasOwn(expected, key)) {
      list.add(
        `output.hdr_gain_map.${key}`,
        'is not a field the current writers record.',
      )
    }
  }
}

function checkHeader(list: IssueList, manifest: Fields): void {
  if (manifest.manifest_version !== 2) {
    list.add(
      'manifest_version',
      `must be 2, got ${describeValue(manifest.manifest_version)}.`,
    )
  }
  list.oneOf(manifest, 'kind', 'kind', MANIFEST_KINDS)
  const producedAt = manifest.produced_at
  if (
    typeof producedAt !== 'string' ||
    !ISO_8601_UTC_OR_OFFSET.test(producedAt) ||
    !Number.isFinite(Date.parse(producedAt))
  ) {
    list.add(
      'produced_at',
      `must be an ISO 8601 timestamp, got ${describeValue(producedAt)}.`,
    )
  }
  if (manifest.parent_manifest_sha256 !== null) {
    list.sha256(manifest, 'parent_manifest_sha256', 'parent_manifest_sha256')
  }
}

function hashMatches(manifest: Fields): boolean {
  const claimed = manifest.manifest_sha256
  if (typeof claimed !== 'string') return false
  try {
    return computeManifestSha256(manifest) === claimed
  } catch {
    // Values JSON cannot represent (NaN, BigInt, ...) cannot be hashed.
    return false
  }
}

/**
 * Verify `manifest_sha256` over the complete object as given, then check the
 * v2 structure. Every issue is reported, the hash mismatch first. On success
 * the input object itself is returned, typed; nothing is copied or
 * normalized.
 */
export function parseRenderManifest(value: unknown): ParseRenderManifestResult {
  if (!isFields(value)) {
    return {
      ok: false,
      issues: [
        {
          path: 'manifest',
          message: `must be a JSON object, got ${describeValue(value)}.`,
        },
      ],
    }
  }
  const list = new IssueList()
  if (!hashMatches(value)) {
    list.add(
      'manifest_sha256',
      'does not match the canonical content (tampered or corrupted).',
    )
  }
  checkHeader(list, value)
  if (value.manifest_version === 2 && Object.hasOwn(value, 'lut')) {
    list.add('lut', 'is not a field of render manifest v2.')
  }
  checkSourceRaw(list, value)
  checkCalibration(list, value)
  const descriptor = checkColorGraphIdentity(
    value.color_graph,
    'color_graph',
    list.add,
  )
  checkLook(list, value, descriptor)
  checkRenderParams(list, value)
  checkPolicy(list, value)
  checkEnvironment(list, value)
  checkOutput(list, value)
  return list.issues.length === 0
    ? { ok: true, manifest: value as unknown as RenderManifest }
    : { ok: false, issues: list.issues }
}
