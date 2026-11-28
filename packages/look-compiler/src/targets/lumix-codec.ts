import { parseCubeLUT } from '@lumaforge/luma-color-runtime'
import { sha256Hex } from '@lumaforge/render-engine/manifest'

import type { ArtifactNaming, EncodedArtifact } from '../compile'

export interface LumixTable {
  readonly size: number
  readonly data: Float32Array
}

const encoder = new TextEncoder()

// DC-L10 Operating Instructions, LUT Library: alphanumeric basename, at most eight
// characters on FAT32. The card root contains the .cube file.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html
function cardFilename(
  { title, occupied }: ArtifactNaming,
  digest: string,
): string {
  const stem =
    title
      .normalize('NFKD')
      .replace(/[^a-z0-9]/gi, '')
      .toUpperCase() || 'LOOK'
  const existing = new Map(
    Array.from(occupied ?? [], ([name, hash]) => [name.toUpperCase(), hash]),
  )
  let name = stem.slice(0, 8)
  let attempt = 0
  while (
    /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(name) ||
    (existing.has(`${name}.CUBE`) && existing.get(`${name}.CUBE`) !== digest)
  ) {
    const hashPrefix = digest.slice(0, 4).toUpperCase()
    const suffix =
      attempt === 0
        ? hashPrefix
        : hashPrefix.slice(0, 3) + attempt.toString(36).toUpperCase()
    name = stem.slice(0, Math.max(0, 8 - suffix.length)) + suffix.slice(-8)
    attempt++
  }
  return `${name}.CUBE`
}

function printSample(value: number): string {
  return Object.is(value, -0) ? '-0.00000000' : value.toPrecision(9)
}

export function encodeLumixCube(
  table: LumixTable,
  naming: ArtifactNaming,
): EncodedArtifact {
  const title = naming.title.replace(/["\r\n]/g, ' ').trim() || 'Look'
  const lines = [
    `TITLE "${title}"`,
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
  const bytes = encoder.encode(`${lines.join('\n')}\n`)
  const sha256 = sha256Hex(bytes)
  return {
    bytes,
    sha256,
    filename: cardFilename(naming, sha256),
    mediaType: 'text/plain',
  }
}

export function decodeLumixCube(bytes: Uint8Array): LumixTable {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const table = parseCubeLUT(text)
  if (
    table.lumixPhotoStyle !== 'VLOG' ||
    table.domainMin.some((x) => x !== 0) ||
    table.domainMax.some((x) => x !== 1) ||
    table.comments.some((comment) =>
      /^(?:GRAINEFFECT|COLORNOISE|SHARPNESS|NOISEREDUCTION)\b/.test(comment),
    )
  )
    throw new Error(
      'The LUMIX model requires an unadjusted VLOG base and the full unit table domain.',
    )
  return { size: table.size, data: table.data }
}
