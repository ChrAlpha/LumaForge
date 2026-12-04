import type { AdobeRgbTableSpace } from '@lumaforge/luma-color-runtime'
import {
  ADOBE_RGB_TABLE_GAMMAS,
  ADOBE_RGB_TABLE_PRIMARIES,
} from '@lumaforge/luma-color-runtime'

const primaries = ADOBE_RGB_TABLE_PRIMARIES.map((entry) => entry.id)
const gammas = ADOBE_RGB_TABLE_GAMMAS.map((entry) => entry.id)
const gamuts = ['clip', 'extend'] as const

export interface AdobeRgbTable extends AdobeRgbTableSpace {
  readonly dimensions: 1 | 3
  readonly divisions: number
  /** Absolute RGB triplets, red coordinate varying fastest in a 3D grid. */
  readonly samples: Uint16Array
  readonly gamut: (typeof gamuts)[number]
  readonly minAmount: number
  readonly maxAmount: number
  /** Bit 0 is EmbedNever (dng_big_table.h). */
  readonly flags: 0 | 1
}

export class AdobeRgbTableError extends Error {
  constructor(
    readonly code: string,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'AdobeRgbTableError'
  }
}

const headerBytes = 16
const metadataBytes = 28
const max3dDivisions = 64
export const maxAdobeTableBytes =
  headerBytes + 6 * max3dDivisions ** 3 + metadataBytes + 4

function sampleCount(dimensions: number, divisions: number) {
  if (dimensions !== 1 && dimensions !== 3)
    throw new AdobeRgbTableError('unsupported-dimensions')
  if (
    !Number.isInteger(divisions) ||
    divisions < 2 ||
    divisions > (dimensions === 1 ? 65 : max3dDivisions)
  )
    throw new AdobeRgbTableError('unsupported-divisions')
  return divisions ** dimensions * 3
}

function checkAmounts(min: number, max: number) {
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min < 0 ||
    min > 1 ||
    max < 1
  )
    throw new AdobeRgbTableError('invalid-amount-bounds')
}

/** Move one sample to its little-endian wire word, or back when decoding. */
function transferSample(
  samples: Uint16Array,
  index: number,
  wire: Uint8Array,
  offset: number,
  base: number,
  encode: boolean,
) {
  if (encode) {
    const difference = samples[index] - base
    wire[offset] = difference
    wire[offset + 1] = difference >> 8
  } else samples[index] = (wire[offset] | (wire[offset + 1] << 8)) + base
}

// dng_big_table.cpp: dng_rgb_table::GetStream and PutStream. The wire runs
// blue fastest and stores differences modulo 2^16 from each channel's ramp.
function transferSamples(
  dimensions: number,
  divisions: number,
  samples: Uint16Array,
  wire: Uint8Array,
  encode: boolean,
) {
  const ramp = Uint16Array.from({ length: divisions }, (_, i) =>
    Math.floor((i * 65535 + (divisions >>> 1)) / (divisions - 1)),
  )
  let offset = 0
  if (dimensions === 1) {
    for (let i = 0; i < divisions; i++)
      for (let c = 0; c < 3; c++, offset += 2)
        transferSample(samples, 3 * i + c, wire, offset, ramp[i], encode)
    return
  }
  for (let r = 0; r < divisions; r++)
    for (let g = 0; g < divisions; g++)
      for (let b = 0; b < divisions; b++, offset += 6) {
        const index = 3 * ((b * divisions + g) * divisions + r)
        transferSample(samples, index, wire, offset, ramp[r], encode)
        transferSample(samples, index + 1, wire, offset + 2, ramp[g], encode)
        transferSample(samples, index + 2, wire, offset + 4, ramp[b], encode)
      }
}

function codeFor<T>(values: readonly T[], value: T, field: string): number {
  const code = values.indexOf(value)
  if (code < 0) throw new AdobeRgbTableError(`unsupported-${field}`)
  return code
}

export function encodeAdobeRgbTable(
  table: AdobeRgbTable,
): Uint8Array<ArrayBuffer> {
  const { dimensions, divisions, samples, minAmount, maxAmount, flags } = table
  const count = sampleCount(dimensions, divisions)
  if (
    Object.prototype.toString.call(samples) !== '[object Uint16Array]' ||
    samples.length !== count
  )
    throw new AdobeRgbTableError('invalid-samples')
  checkAmounts(minAmount, maxAmount)
  if (flags !== 0 && flags !== 1) throw new AdobeRgbTableError('unknown-flags')
  const metadata = headerBytes + 2 * count
  const bytes = new Uint8Array(metadata + metadataBytes + (flags ? 4 : 0))
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 1, true)
  view.setUint32(4, 1, true)
  view.setUint32(8, dimensions, true)
  view.setUint32(12, divisions, true)
  view.setUint32(
    metadata,
    codeFor(primaries, table.primaries, 'primaries'),
    true,
  )
  view.setUint32(metadata + 4, codeFor(gammas, table.gamma, 'gamma'), true)
  view.setUint32(metadata + 8, codeFor(gamuts, table.gamut, 'gamut'), true)
  view.setFloat64(metadata + 12, minAmount, true)
  view.setFloat64(metadata + 20, maxAmount, true)
  if (flags) view.setUint32(metadata + metadataBytes, flags, true)
  transferSamples(
    dimensions,
    divisions,
    samples,
    bytes.subarray(headerBytes, metadata),
    true,
  )
  return bytes
}

export function decodeAdobeRgbTable(bytes: Uint8Array): AdobeRgbTable {
  if (bytes.length < headerBytes)
    throw new AdobeRgbTableError('truncated-stream')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 1)
    throw new AdobeRgbTableError('unsupported-type')
  if (view.getUint32(4, true) !== 1)
    throw new AdobeRgbTableError('unsupported-version')
  const dimensions = view.getUint32(8, true)
  const divisions = view.getUint32(12, true)
  const count = sampleCount(dimensions, divisions)
  const metadata = headerBytes + 2 * count
  const end = metadata + metadataBytes
  if (bytes.length < end) throw new AdobeRgbTableError('truncated-stream')
  let flags: 0 | 1 = 0
  if (bytes.length !== end) {
    if (bytes.length !== end + 4) throw new AdobeRgbTableError('trailing-bytes')
    const word = view.getUint32(end, true)
    if (word === 0) throw new AdobeRgbTableError('noncanonical-zero-flags')
    if (word !== 1) throw new AdobeRgbTableError('unknown-flags')
    flags = word
  }
  const primary = primaries[view.getUint32(metadata, true)]
  const gamma = gammas[view.getUint32(metadata + 4, true)]
  const gamut = gamuts[view.getUint32(metadata + 8, true)]
  if (!primary) throw new AdobeRgbTableError('unsupported-primaries')
  if (!gamma) throw new AdobeRgbTableError('unsupported-gamma')
  if (!gamut) throw new AdobeRgbTableError('unsupported-gamut')
  const minAmount = view.getFloat64(metadata + 12, true)
  const maxAmount = view.getFloat64(metadata + 20, true)
  checkAmounts(minAmount, maxAmount)
  const samples = new Uint16Array(count)
  transferSamples(
    dimensions,
    divisions,
    samples,
    bytes.subarray(headerBytes, metadata),
    false,
  )
  return {
    dimensions: dimensions as 1 | 3,
    divisions,
    samples,
    primaries: primary,
    gamma,
    gamut,
    minAmount,
    maxAmount,
    flags,
  }
}
