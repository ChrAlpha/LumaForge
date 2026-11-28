// Closed-record checks for the executable parts of a manifest, used only by
// `parseRenderManifest`: the recorded `color_graph` identity, and the field
// rules the executable `render_params` sections share with it.
//
// A reader replays the color graph a manifest records, so the descriptor must
// be one this engine writes: the current `descriptor_version`, the step
// sequence of a supported export graph, every step with exactly the fields
// that step records, and a fingerprint that hashes the descriptor as given.
// Nothing is defaulted or normalized; an older or unversioned descriptor is
// refused rather than read as current.

import {
  EXPORT_HDR_LUT_STEP_KINDS,
  EXPORT_LUT_STEP_KINDS,
  EXPORT_PLAIN_STEP_KINDS,
  hasValidLUTDomain,
  HDR_NOMINAL_PEAK_NITS,
  HDR_REFERENCE_WHITE_NITS,
  HDR_TO_SDR_TONE_MAP,
  HDR_TRANSFER_IDS,
  HLG_SYSTEM_GAMMA,
  HSL_BAND_IDS,
  isHdrTransfer,
  isSupportedLUTSize,
  LOOK_SIGNAL_RANGES,
  lutTableSampleCount,
  validateLookContract,
} from '@lumaforge/luma-color-runtime'

import { fingerprintColorGraph } from './color-graph-descriptor'
import type { FieldRules, Fields, IssueReporter } from './record-validation'
import {
  checkField,
  checkRecord,
  describeValue,
  isFields,
} from './record-validation'
import type { ColorGraphDescriptor } from './render-manifest'
import { COLOR_GRAPH_DESCRIPTOR_VERSION } from './render-manifest'

const BAND_SHIFT: FieldRules = {
  hue: 'number',
  saturation: 'number',
  lightness: 'number',
}

/** All eight HSL bands, each with all three axes. */
export const HSL_BANDS: FieldRules = Object.fromEntries(
  HSL_BAND_IDS.map((band) => [band, { record: BAND_SHIFT }]),
)

const LUMINANCE = 'vec3'
const SIGNAL_RANGE = { oneOf: LOOK_SIGNAL_RANGES }

/** The fields each step of a current descriptor records. */
const STEP_FIELDS: Readonly<Record<string, FieldRules>> = {
  'input-linear-prophoto': {},
  'raw-render-exposure': { ev: 'number' },
  'user-color-balance': {
    temperature: 'number',
    tint: 'number',
    operator: { oneOf: ['linear-prophoto-relative-rgb-gain'] },
    luminanceCoefficients: LUMINANCE,
  },
  'user-exposure': { ev: 'number' },
  'user-contrast': {
    amount: 'number',
    pivot: 'number',
    operator: { oneOf: ['linear-prophoto-luminance-scale'] },
    luminanceCoefficients: LUMINANCE,
    zeroLuminanceMode: { oneOf: ['return-black'] },
  },
  'user-regional-tone': {
    highlights: 'number',
    shadows: 'number',
    whites: 'number',
    blacks: 'number',
    operator: { oneOf: ['linear-prophoto-log-luminance-regions'] },
    pivot: 'number',
    luminanceCoefficients: LUMINANCE,
    zeroLuminanceMode: { oneOf: ['return-black'] },
  },
  'user-saturation': {
    operator: { oneOf: ['oklab-chroma-with-skin-protection'] },
    saturation: 'number',
    vibrance: 'number',
    satMaxFactor: 'number',
    vibMaxFactor: 'number',
    chromaRef: 'number',
    skinHueCenterDeg: 'number',
    skinHueSigmaDeg: 'number',
    skinProtectStrength: 'number',
  },
  'user-selective-color': {
    bands: { record: HSL_BANDS },
    chromaClampLow: 'number',
    chromaClampHigh: 'number',
    workingSpace: { oneOf: ['oklab-via-prophoto-d65'] },
    operator: { oneOf: ['oklch-per-band-shift'] },
    constantsVersion: 'count',
  },
  'gamut-to-lut-input': { gamut: 'string' },
  'encode-lut-transfer': { transfer: 'string', range: SIGNAL_RANGE },
  lut3d: {
    size: 'count',
    domain_min: 'vec3',
    domain_max: 'vec3',
    data_length: 'count',
    data_sha256: 'sha256',
    data_encoding: { oneOf: ['float32-le'] },
  },
  'lut-output-to-srgb': {
    transfer: 'string',
    range: SIGNAL_RANGE,
    role: 'string',
    intensity: 'number',
  },
  'lut-hdr-output-to-srgb': {
    transfer: { oneOf: HDR_TRANSFER_IDS },
    range: SIGNAL_RANGE,
    role: 'string',
    intensity: 'number',
    referenceWhiteNits: HDR_REFERENCE_WHITE_NITS,
    nominalPeakNits: HDR_NOMINAL_PEAK_NITS,
    hlgSystemGamma: HLG_SYSTEM_GAMMA,
    toneMap: { oneOf: [HDR_TO_SDR_TONE_MAP] },
  },
  'output-srgb': {},
}

const CONTRACT: FieldRules = {
  gamut: 'string',
  transfer: 'string',
  range: SIGNAL_RANGE,
}
const LUT_PROFILE: FieldRules = {
  role: 'string',
  input: { record: CONTRACT },
  output: { record: CONTRACT },
}

function stepKind(step: unknown): unknown {
  return isFields(step) ? step.kind : undefined
}

function checkSteps(
  steps: unknown,
  appliesLut: boolean,
  path: string,
  report: IssueReporter,
): void {
  if (!Array.isArray(steps)) {
    report(path, `must be an array, got ${describeValue(steps)}.`)
    return
  }
  const kinds = steps.map(stepKind)
  const sequences: readonly (readonly string[])[] = appliesLut
    ? [EXPORT_LUT_STEP_KINDS, EXPORT_HDR_LUT_STEP_KINDS]
    : [EXPORT_PLAIN_STEP_KINDS]
  const expected = sequences.find(
    (sequence) =>
      kinds.length === sequence.length &&
      kinds.every((kind, index) => kind === sequence[index]),
  )
  if (!expected) {
    report(
      path,
      `must be ${appliesLut ? 'a LUT' : 'the plain'} export step sequence (${sequences.map((sequence) => sequence.join(', ')).join('; or ')}); got ${kinds.map((kind) => (typeof kind === 'string' ? kind : describeValue(kind))).join(', ') || 'no steps'}.`,
    )
    return
  }
  steps.forEach((step, index) => {
    const kind = expected[index]!
    const { kind: _kind, ...fields } = step as Fields
    checkRecord(fields, STEP_FIELDS[kind]!, `${path}.${index}`, report)
  })
}

/** The declared table and every repeated signal identifier must describe the same executable look. */
function checkDescriptorLook(
  descriptor: ColorGraphDescriptor,
  path: string,
  report: IssueReporter,
): void {
  const profile = descriptor.lut_profile
  if (!profile) return
  const issues = validateLookContract(profile)
  if (issues.length) {
    for (const issue of issues) report(`${path}.lut_profile`, issue.message)
    return
  }

  for (const [index, step] of descriptor.steps.entries()) {
    const stepPath = `${path}.steps.${index}`
    let identifiers: Record<string, string>
    switch (step.kind) {
      case 'lut3d':
        if (!isSupportedLUTSize(step.size))
          report(`${stepPath}.size`, 'must be a supported LUT size.')
        if (step.data_length !== lutTableSampleCount(step.size))
          report(
            `${stepPath}.data_length`,
            'must equal the RGB sample count for the declared size.',
          )
        if (!hasValidLUTDomain(step.domain_min, step.domain_max))
          report(
            `${stepPath}.domain_max`,
            'must exceed the domain minimum on each channel.',
          )
        continue
      case 'gamut-to-lut-input':
        identifiers = { gamut: profile.input.gamut }
        break
      case 'encode-lut-transfer':
        identifiers = {
          transfer: profile.input.transfer,
          range: profile.input.range,
        }
        break
      case 'lut-output-to-srgb':
      case 'lut-hdr-output-to-srgb':
        identifiers = {
          kind: isHdrTransfer(profile.output.transfer)
            ? 'lut-hdr-output-to-srgb'
            : 'lut-output-to-srgb',
          transfer: profile.output.transfer,
          range: profile.output.range,
          role: profile.role,
        }
        break
      default:
        continue
    }
    for (const [field, declared] of Object.entries(identifiers)) {
      if (step[field] !== declared)
        report(
          `${stepPath}.${field}`,
          `must agree with the look contract (${declared}).`,
        )
    }
  }
}

function fingerprintOf(descriptor: Fields): string | null {
  try {
    return fingerprintColorGraph(descriptor as ColorGraphDescriptor)
  } catch {
    return null
  }
}

/**
 * Check a recorded `color_graph` identity: a lowercase hex fingerprint over a
 * descriptor of the current version, held to the structure this engine
 * writes. The fingerprint is compared only once the structure holds.
 */
export function checkColorGraphIdentity(
  graph: unknown,
  path: string,
  report: IssueReporter,
): ColorGraphDescriptor | null {
  if (!isFields(graph)) {
    report(path, `must be an object, got ${describeValue(graph)}.`)
    return null
  }
  let failed = false
  const track: IssueReporter = (issuePath, message) => {
    failed = true
    report(issuePath, message)
  }
  checkField(graph.fingerprint, 'sha256', `${path}.fingerprint`, track)
  const descriptorPath = `${path}.descriptor`
  const descriptor = graph.descriptor
  if (!isFields(descriptor)) {
    track(
      descriptorPath,
      `must be an object, got ${describeValue(descriptor)}.`,
    )
    return null
  }
  if (descriptor.descriptor_version !== COLOR_GRAPH_DESCRIPTOR_VERSION) {
    track(
      `${descriptorPath}.descriptor_version`,
      `must be ${COLOR_GRAPH_DESCRIPTOR_VERSION}, the descriptor version this engine writes and verifies, got ${describeValue(descriptor.descriptor_version)}.`,
    )
    return null
  }
  const { steps, lut_profile: lutProfile, ...rest } = descriptor
  checkRecord(
    rest,
    {
      descriptor_version: 'count',
      output_gamut: { oneOf: ['srgb-rec709'] },
      output_transfer: { oneOf: ['srgb'] },
    },
    descriptorPath,
    track,
  )
  if (!Object.hasOwn(descriptor, 'lut_profile')) {
    track(
      `${descriptorPath}.lut_profile`,
      'must be null or an object, got missing.',
    )
  } else if (lutProfile !== null) {
    checkRecord(lutProfile, LUT_PROFILE, `${descriptorPath}.lut_profile`, track)
  }
  checkSteps(steps, lutProfile != null, `${descriptorPath}.steps`, track)
  if (!failed)
    checkDescriptorLook(
      descriptor as ColorGraphDescriptor,
      descriptorPath,
      track,
    )
  if (failed) return null
  if (fingerprintOf(descriptor) !== graph.fingerprint) {
    report(`${path}.fingerprint`, 'does not match the recorded descriptor.')
    return null
  }
  return descriptor as ColorGraphDescriptor
}
