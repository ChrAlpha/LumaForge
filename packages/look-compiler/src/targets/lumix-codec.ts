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

function printSample(value: number): string {
  return Object.is(value, -0) ? '-0.00000000' : value.toPrecision(9)
}

export function encodeLumixCube(
  table: LumixTable,
  lookTitle: string,
): Uint8Array {
  const lines = [
    formatLumixTitleLine(lookTitle),
    '#LUMIXPHOTOSTYLE VLOG',
    `LUT_3D_SIZE ${table.size}`,
  ]
  for (let i = 0; i < table.data.length; i += 3)
    lines.push(
      [
        printSample(table.data[i]),
        printSample(table.data[i + 1]),
        printSample(table.data[i + 2]),
      ].join(' '),
    )
  return encoder.encode(`${lines.join('\n')}\n`)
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
