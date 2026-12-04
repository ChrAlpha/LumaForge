import type { CubeFormat } from '@lumaforge/luma-color-runtime'
import {
  formatLumixTitleLine,
  parseCubeLUT,
} from '@lumaforge/luma-color-runtime'

export interface LumixTable {
  readonly size: number
  readonly data: Float32Array
}

const encoder = new TextEncoder()
const powers = Array.from({ length: 13 }, (_, k) => 10 ** k)

/**
 * Write `value.toPrecision(9)` as ASCII, and -0 with its sign. A float32
 * sample has a 24-bit significand, so scaling it by 10^k for k <= 12 is exact
 * in a double, and rounding the scaled value half up picks the nine digits
 * toPrecision picks. That covers 10^-4 < |value| < 10^9, which toPrecision
 * writes in fixed point; other values go through toPrecision itself.
 */
function writeSample(out: Uint8Array, offset: number, value: number): number {
  const magnitude = Math.abs(value)
  if (!(magnitude > 1e-4 && magnitude < 1e9)) {
    const text = Object.is(value, -0) ? '-0.00000000' : value.toPrecision(9)
    for (let i = 0; i < text.length; i++) out[offset++] = text.charCodeAt(i)
    return offset
  }
  // The decimal exponent e has 10^e <= magnitude < 10^(e + 1).
  let exponent = -1
  while (exponent < 8 && magnitude * powers[7 - exponent] >= 1e8) exponent++
  while (magnitude * powers[8 - exponent] < 1e8) exponent--
  let digits = Math.round(magnitude * powers[8 - exponent])
  if (digits === 1e9) {
    digits = 1e8
    exponent++
  }
  if (value < 0) out[offset++] = 45
  if (exponent < 0) {
    out[offset++] = 48
    out[offset++] = 46
    for (let zeros = -exponent - 1; zeros > 0; zeros--) out[offset++] = 48
  }
  // Nine digits from the last, with a point after the first e + 1 of them.
  const point = exponent >= 0 && exponent < 8 ? exponent + 1 : -1
  const end = offset + (point > 0 ? 10 : 9)
  offset = end
  for (let i = 8; i >= 0; i--) {
    const rest = (digits / 10) | 0
    out[--offset] = 48 + digits - rest * 10
    digits = rest
    if (i === point) out[--offset] = 46
  }
  return end
}

export function encodeLumixCube(
  table: LumixTable,
  lookTitle: string,
): Uint8Array {
  const header = encoder.encode(
    `${formatLumixTitleLine(lookTitle)}\n#LUMIXPHOTOSTYLE VLOG\nLUT_3D_SIZE ${table.size}\n`,
  )
  const { data } = table
  // Each sample takes at most 16 characters and a separator.
  const bytes = new Uint8Array(header.length + 17 * data.length)
  bytes.set(header)
  let offset = header.length
  for (let i = 0; i < data.length; i += 3) {
    offset = writeSample(bytes, offset, data[i])
    bytes[offset++] = 32
    offset = writeSample(bytes, offset, data[i + 1])
    bytes[offset++] = 32
    offset = writeSample(bytes, offset, data[i + 2])
    bytes[offset++] = 10
  }
  return bytes.slice(0, offset)
}

/**
 * A cube that reads, but is not a card file the LUMIX model describes: an
 * unadjusted VLOG photo style over the unit table domain.
 */
export class LumixCardBaseError extends Error {
  readonly code = 'lumix-card-base'
  constructor() {
    super(
      'The LUMIX model requires an unadjusted VLOG base and the full unit table domain.',
    )
    this.name = 'LumixCardBaseError'
  }
}

export function decodeLumixCube(
  bytes: Uint8Array,
  format?: CubeFormat,
): LumixTable {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const table = parseCubeLUT(text, { format })
  if (
    table.lumixPhotoStyle !== 'VLOG' ||
    table.domainMin.some((x) => x !== 0) ||
    table.domainMax.some((x) => x !== 1) ||
    table.comments.some((comment) =>
      /^(?:GRAINEFFECT|COLORNOISE|SHARPNESS|NOISEREDUCTION)\b/.test(comment),
    )
  )
    throw new LumixCardBaseError()
  return { size: table.size, data: table.data }
}
