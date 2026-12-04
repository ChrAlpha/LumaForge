import type {
  AdobeRgbTableSpace,
  ColorTriplet,
  Look,
} from '@lumaforge/luma-color-runtime'
import {
  adobeRgbTableSignal,
  adobeRgbTableSpace,
  compressLutInputToDomain,
  createRowBandProcessor,
  getGamutMatrix,
  isHdrTransfer,
  matVec3,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
  sampleLutTetrahedral,
  TRANSFER_FUNCTIONS,
  validateLook,
  writeBaseDisplayLinear,
} from '@lumaforge/luma-color-runtime'

import type { CompileTarget, TargetOptions } from '../compile'
import type { LookTestSet } from '../test-set'
import type { AdobeRgbTable } from './adobe-rgbtable'
import { writeAdobeXmp } from './adobe-xmp'
import { adobeTableGrid, assertTableOnlyProfile } from './adobe-xmp-ingest'
import { adobeXmpPrefixBytes, hasAdobeXmpPrefix } from './adobe-xmp-packet'
import { readAdobeXmp } from './adobe-xmp-reader'

type Interpolation = 'tetrahedral'

// dng_big_table.h kMaxDivisions3D: the largest 3D table the DNG SDK 1.7.1
// reads, and what Camera Raw's Create Profile writes. Camera Raw 18.7 renders
// up to 64 divisions (rawmakase docs/lightroom-profiles.md, "RGB tables").
const SDK_MAX_DIVISIONS = 32

// The table applies to the display image whatever base renders it, and the
// format specifies its evaluator, so display looks measure against the spec.
const displayModel = {
  id: 'acr-rgbtable-display',
  version: 1,
  validation: 'spec',
} as const
// Camera Raw feeds the table its own base rendering, which is unknown. This
// model assumes LumaForge's display image, the base the display looks read.
const naiveModel = {
  id: 'acr-base-naive-v1',
  version: 1,
  validation: 'unverified',
} as const

const srgb = TRANSFER_FUNCTIONS.srgb
const unitDomain = [0, 0, 0] as const
const unitDomainMax = [1, 1, 1] as const
const srgbSpace: AdobeRgbTableSpace = { primaries: 'srgb', gamma: 'srgb' }
const widestSpace: AdobeRgbTableSpace = {
  primaries: 'prophoto',
  gamma: 'gamma18',
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const quantize = (value: number) => Math.round(value * 65535)

function isDisplayLook(look: Look): boolean {
  return look.contract.role === 'display-look'
}

/** The RGBTable space a display look's own table is in, when one exists. */
function lookTableSpace(look: Look): AdobeRgbTableSpace | undefined {
  const { input, output } = look.contract
  if (
    !isDisplayLook(look) ||
    input.range !== 'full' ||
    output.range !== 'full' ||
    input.gamut !== output.gamut ||
    input.transfer !== output.transfer
  )
    return undefined
  return adobeRgbTableSpace(input)
}

/** An RGBTable holds [0, 1] samples over the full unit cube. */
function fitsTable(look: Look): boolean {
  const { domainMin, domainMax, data } = look.operator
  return (
    domainMin.every((x) => x === 0) &&
    domainMax.every((x) => x === 1) &&
    data.every((value) => value >= 0 && value <= 1)
  )
}

function table3d(
  space: AdobeRgbTableSpace,
  divisions: number,
  samples: Uint16Array,
): AdobeRgbTable {
  return {
    ...space,
    dimensions: 3,
    divisions,
    samples,
    gamut: 'clip',
    minAmount: 0,
    maxAmount: 2,
    flags: 0,
  }
}

/**
 * The space a computed table is in. The executor compresses a display
 * look's input in the look's own encoding, so a display look keeps its input
 * space when an RGB table can name it. A look read through the naive base
 * uses ProPhoto/gamma 1.8, which measured best for those looks on the test
 * set (skin and colorchecker).
 */
function computedSpace(look: Look): AdobeRgbTableSpace {
  if (!isDisplayLook(look)) return widestSpace
  return adobeRgbTableSpace(look.contract.input) ?? srgbSpace
}

function fit(
  look: Look,
  intensity: number,
  options: TargetOptions,
  signal?: AbortSignal,
): AdobeRgbTable {
  const { size, data } = look.operator
  const space = lookTableSpace(look)
  if (space && intensity === 1 && size <= options.grid && fitsTable(look))
    return table3d(space, size, Uint16Array.from(data, quantize))
  // Run the look's own apply sequence on the table's nodes: display looks
  // over their display base, other looks with the nodes read as scene light.
  const divisions = options.grid
  const tableSpace = computedSpace(look)
  const { gamut, transfer } = adobeRgbTableSignal(tableSpace)
  const curve = TRANSFER_FUNCTIONS[transfer]
  const toProPhoto = getGamutMatrix(gamut, 'prophoto-rgb')
  const fromSrgb = getGamutMatrix('srgb-rec709', gamut)
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    look,
    intensity,
  })
  if (!graph.supported) throw new Error(graph.message)
  const processor = createRowBandProcessor({
    graph,
    width: divisions * divisions,
    rowBandRows: 1,
    output: 'srgb-f64',
  })
  const light = Array.from({ length: divisions }, (_, i) =>
    curve.decode(i / (divisions - 1)),
  )
  const plane = new Float32Array(divisions * divisions * 3)
  const samples = new Uint16Array(divisions ** 3 * 3)
  for (let b = 0; b < divisions; b++) {
    signal?.throwIfAborted()
    for (let g = 0, i = 0; g < divisions; g++)
      for (let r = 0; r < divisions; r++, i += 3) {
        const node = matVec3(toProPhoto, [light[r], light[g], light[b]])
        plane[i] = node[0]
        plane[i + 1] = node[1]
        plane[i + 2] = node[2]
      }
    const row = processor.processFloatRows(plane, 1)
    for (let i = 0; i < row.length; i += 3) {
      const linear = matVec3(fromSrgb, [
        srgb.decode(row[i]),
        srgb.decode(row[i + 1]),
        srgb.decode(row[i + 2]),
      ])
      for (let c = 0; c < 3; c++)
        samples[b * plane.length + i + c] = quantize(
          clamp01(curve.encode(Math.max(0, linear[c]))),
        )
    }
  }
  return table3d(tableSpace, divisions, samples)
}

const grids = new WeakMap<AdobeRgbTable, Float32Array>()

function tableGrid(table: AdobeRgbTable): Float32Array {
  let grid = grids.get(table)
  if (!grid) grids.set(table, (grid = adobeTableGrid(table)))
  return grid
}

/**
 * The table on the display image a display look reads: the scene through
 * LumaForge's display base (`linear-clip-srgb`), in the table's encoding and
 * compressed into its domain as the executor feeds a LUT. The table is then
 * evaluated as the DNG SDK does (dng_reference.cpp RefRGBtoRGBTable3D):
 * matrix to the table primaries, pin to [0, 1], gamma encode, tetrahedral
 * interpolation, decode, matrix back. Amount is 100%.
 */
function render(table: AdobeRgbTable, set: LookTestSet): Float64Array {
  const grid = tableGrid(table)
  const { gamut, transfer } = adobeRgbTableSignal(table)
  const toTable = getGamutMatrix('srgb-rec709', gamut)
  const fromTable = getGamutMatrix(gamut, 'srgb-rec709')
  const curve = TRANSFER_FUNCTIONS[transfer]
  const scene = set.prophotoLinear
  const out = new Float64Array(scene.length)
  const base: [number, number, number] = [0, 0, 0]
  const encoded: [number, number, number] = [0, 0, 0]
  const coordinates: [number, number, number] = [0, 0, 0]
  const pixel: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < scene.length; i += 3) {
    writeBaseDisplayLinear(scene[i], scene[i + 1], scene[i + 2], base)
    const linear = matVec3(toTable, base)
    for (let c = 0; c < 3; c++) encoded[c] = curve.encode(linear[c])
    compressLutInputToDomain(encoded, unitDomain, unitDomainMax, coordinates)
    // The sampler pins each coordinate to [0, 1], as the SDK clips.
    sampleLutTetrahedral(
      grid,
      table.divisions,
      coordinates[0],
      coordinates[1],
      coordinates[2],
      pixel,
    )
    const decoded: ColorTriplet = [
      curve.decode(pixel[0]),
      curve.decode(pixel[1]),
      curve.decode(pixel[2]),
    ]
    const back = matVec3(fromTable, decoded)
    for (let c = 0; c < 3; c++) out[i + c] = srgb.encode(clamp01(back[c]))
  }
  return out
}

/** Whether the table holds the look's own nodes, quantized as the codec stores them. */
function holdsLookNodes(table: AdobeRgbTable, look: Look): boolean {
  const space = lookTableSpace(look)
  return (
    table.dimensions === 3 &&
    space?.primaries === table.primaries &&
    space.gamma === table.gamma &&
    table.divisions === look.operator.size &&
    fitsTable(look) &&
    look.operator.data.every((value, i) => quantize(value) === table.samples[i])
  )
}

const reservedNames = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** The profile's file name: the title's ASCII letters and digits. */
export function cameraRawFilename(title: string, lookSha256: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/g, '')
  if (!slug) return `look-${lookSha256.slice(0, 8)}.xmp`
  return `${reservedNames.test(slug) ? `${slug}-look` : slug}.xmp`
}

export const adobeRgbTableXmp = {
  id: 'adobe-rgbtable-xmp',
  version: 1,
  mediaType: 'application/rdf+xml',
  extension: 'xmp',
  delivery: {
    kind: 'camera-raw-profiles',
    constraints: [
      "Install in Camera Raw's Settings folder, or import in Lightroom Classic with Import Profiles & Presets.",
      'A table above 32 divisions needs Camera Raw 18.7 or later.',
    ],
    filename: cameraRawFilename,
  },
  isDeliveredFilename: (name) =>
    name.endsWith('.xmp') && cameraRawFilename(name.slice(0, -4), '') === name,
  options: {
    grid: {
      values: [SDK_MAX_DIVISIONS, 64],
      description:
        'Grid limit: 32 for every Camera Raw, 64 for Camera Raw 18.7 or later.',
    },
  },
  models: [
    {
      model: displayModel,
      roles: ['display-look'],
      inputClasses: ['display-referred'],
    },
    {
      model: naiveModel,
      roles: ['scene-creative', 'technical-output', 'combined-look-output'],
      inputClasses: ['camera-log', 'scene-linear', 'display-referred'],
    },
  ],
  formats: [],
  interpolations: ['tetrahedral'],
  recognizes: (bytes) =>
    hasAdobeXmpPrefix(bytes.subarray(0, adobeXmpPrefixBytes)),
  accepts(look) {
    const issues = validateLook(look)
    if (issues.length)
      return {
        accepted: false,
        reason: 'invalid-look',
        message: issues[0].message,
      }
    if (isHdrTransfer(look.contract.input.transfer))
      return {
        accepted: false,
        reason: 'unsupported-input',
        message:
          'The Camera Raw table target does not accept HDR-signal inputs.',
      }
    return { accepted: true }
  },
  fit,
  encode: (table, title) => writeAdobeXmp(table, title, 'LumaForge'),
  async decode(bytes) {
    const profile = await readAdobeXmp(bytes)
    assertTableOnlyProfile(profile)
    return profile.table
  },
  describe(table, look, compiledIntensity?: number) {
    const options = {
      grid: table.divisions,
      table_space: `${table.primaries}/${table.gamma}`,
    }
    if (holdsLookNodes(table, look))
      return { options, eligibility: { nodes: 'copied' } }
    if (compiledIntensity !== undefined)
      return {
        options,
        eligibility: {
          nodes: 'resampled',
          source_grid: look.operator.size,
          artifact_grid: table.divisions,
        },
      }
    return { options, eligibility: { nodes: 'different' } }
  },
  labels(table, look) {
    const labels: string[] = []
    if (table.dimensions === 3 && table.divisions > SDK_MAX_DIVISIONS)
      labels.push('requires-camera-raw-18.7')
    // Amount blends in the table's encoding, which is the display-look
    // strength mix only for an sRGB table over a display look.
    if (
      !isDisplayLook(look) ||
      table.primaries !== 'srgb' ||
      table.gamma !== 'srgb'
    )
      labels.push('amount-differs-from-strength')
    return labels
  },
  renderPipeline: (table, set) => render(table, set),
  renderEncoding: (table, set, _mode, look) =>
    // A display look's input encoding is the display image the table reads.
    isDisplayLook(look) ? render(table, set) : null,
} as const satisfies CompileTarget<AdobeRgbTable, Interpolation>
