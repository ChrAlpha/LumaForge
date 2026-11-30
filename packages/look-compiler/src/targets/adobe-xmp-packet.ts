import type { SaxesTagNS } from 'saxes'
import { SaxesParser } from 'saxes'

import { maxTableTextLength } from './adobe-table-text'
import { CRS_NS, RDF_NS, XMP_NS } from './adobe-xmp'

// Each base85 character occupies at most four bytes (UTF-32). Allow another
// 64 KiB for the BOM, XML/RDF markup, metadata and packet padding.
export const maxAdobeXmpBytes = 4 * maxTableTextLength + 64 * 1024

// XML 1.0 Appendix F.1: a BOM or the leading '<' distinguishes the Unicode
// byte orders. A bounded prefix may end partway through a character.
// https://www.w3.org/TR/xml/#sec-guessing-no-ext-info
export function decodeXmlText(bytes: Uint8Array, partial = false): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mark = bytes.length >= 4 ? view.getUint32(0) : 0
  const little32 = mark === 0xFFFE0000 || mark === 0x3C000000
  const big32 = mark === 0x0000FEFF || mark === 0x0000003C
  if (little32 || big32) {
    const end = bytes.length - (bytes.length % 4)
    if (!partial && end !== bytes.length)
      throw new Error('Incomplete UTF-32 code point.')
    let text = ''
    const start = mark === 0xFFFE0000 || mark === 0x0000FEFF ? 4 : 0
    for (let offset = start; offset < end; offset += 4) {
      const point = view.getUint32(offset, little32)
      if (point >= 0xD800 && point <= 0xDFFF)
        throw new Error('Invalid UTF-32 code point.')
      text += String.fromCodePoint(point)
    }
    return text
  }
  const prefix = bytes.length >= 2 ? view.getUint16(0) : 0
  const encoding =
    prefix === 0xFFFE || prefix === 0x3C00
      ? 'utf-16le'
      : prefix === 0xFEFF || prefix === 0x003C
        ? 'utf-16be'
        : 'utf-8'
  return new TextDecoder(encoding, { fatal: true }).decode(bytes, {
    stream: partial,
  })
}

// The Adobe toolkit's PickBestRoot also recognizes the original xapmeta name.
export function isXmpWrapper(tag: SaxesTagNS): boolean {
  return (
    tag.uri === XMP_NS && (tag.local === 'xmpmeta' || tag.local === 'xapmeta')
  )
}

/** The leading bytes that suffice to recognize a packet. */
export const adobeXmpPrefixBytes = 4096

/** Recognize a namespace-qualified packet from its bounded byte prefix. */
export function hasAdobeXmpPrefix(prefix: Uint8Array): boolean {
  const parser = new SaxesParser({ xmlns: true })
  let root: SaxesTagNS | undefined
  let declaresCameraRaw = false
  parser.on('opentag', (tag) => {
    root ??= tag
  })
  // A bare RDF document may declare Camera Raw on its Description, before
  // a table attribute whose closing quote is beyond the prefix.
  parser.on('attribute', (attr) => {
    if (
      (attr.prefix === 'xmlns' || attr.name === 'xmlns') &&
      attr.value === CRS_NS
    )
      declaresCameraRaw = true
  })
  try {
    parser.write(decodeXmlText(prefix, true))
  } catch {
    // Keep any positive evidence already parsed. The reader diagnoses the packet.
  }
  return (
    !!root &&
    (isXmpWrapper(root) ||
      (root.uri === RDF_NS && root.local === 'RDF' && declaresCameraRaw))
  )
}
