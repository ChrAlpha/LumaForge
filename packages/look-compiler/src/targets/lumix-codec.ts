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

// DC-L10 Operating Instructions, LUT Library: alphanumeric basename, at most eight
// characters on FAT32. The card root contains the .cube file.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html
export function canonicalLumixCardFilename(name: string): string | null {
  if (!/^[a-z0-9]{1,8}\.cube$/i.test(name)) return null
  const filename = name.toUpperCase()
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\./.test(filename)
    ? null
    : filename
}

export function cardFilename(
  title: string,
  digest: string,
  occupied?: ReadonlyMap<string, string | null>,
): string {
  const stem = title.normalize('NFKD').replace(/[^a-z0-9]/gi, '') || 'LOOK'
  const unavailable = new Set<string>()
  for (const [name, hash] of occupied ?? []) {
    const filename = canonicalLumixCardFilename(name)
    if (filename && hash !== digest) unavailable.add(filename)
  }
  let suffix = ''
  for (let attempt = 0; ; attempt++) {
    const name = `${stem.slice(0, 8 - suffix.length)}${suffix}.CUBE`
    const filename = canonicalLumixCardFilename(name)
    if (filename && !unavailable.has(filename)) return filename
    suffix =
      attempt === 0
        ? digest.slice(0, 4)
        : (digest.slice(0, 3) + attempt.toString(36)).slice(-8)
  }
}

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
