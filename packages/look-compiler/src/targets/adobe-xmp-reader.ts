import type { SaxesTagNS } from 'saxes'
import { SaxesParser } from 'saxes'

import { adobeTableFingerprint } from './adobe-md5'
import { AdobeRgbTableError, decodeAdobeRgbTable } from './adobe-rgbtable'
import { decodeAdobeTableText } from './adobe-table-text'
import { CRS_NS, RDF_NS, XMP_NS } from './adobe-xmp'

interface Element {
  tag: SaxesTagNS
  children: Element[]
  text: string
}

function isElement(node: Element, uri: string, local: string): boolean {
  return node.tag.uri === uri && node.tag.local === local
}

// Adobe XMP Specification Part 1 §7.1 permits Unicode packets and requires
// honoring a leading BOM. TextDecoder covers UTF-8 and the two UTF-16 orders.
function decodeXmlText(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mark = bytes.length >= 4 ? view.getUint32(0) : 0
  const little32 = mark === 0xFFFE0000 || mark === 0x3C000000
  const big32 = mark === 0x0000FEFF || mark === 0x0000003C
  if (little32 || big32) {
    if (bytes.length % 4) throw new Error('Incomplete UTF-32 code point.')
    let text = ''
    const start = mark === 0xFFFE0000 || mark === 0x0000FEFF ? 4 : 0
    for (let offset = start; offset < bytes.length; offset += 4) {
      const point = view.getUint32(offset, little32)
      if (point >= 0xD800 && point <= 0xDFFF)
        throw new Error('Invalid UTF-32 code point.')
      text += String.fromCodePoint(point)
    }
    return text
  }
  const prefix = bytes.length >= 2 ? view.getUint16(0) : 0
  if (prefix === 0xFFFE || prefix === 0x3C00)
    return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  if (prefix === 0xFEFF || prefix === 0x003C)
    return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

function parseXml(bytes: Uint8Array): Element {
  const stack: Element[] = []
  let root: Element | undefined
  const parser = new SaxesParser({ xmlns: true })
  parser.on('opentag', (tag) => {
    const node = { tag, children: [], text: '' }
    const parent = stack.at(-1)
    if (parent) parent.children.push(node)
    else root = node
    stack.push(node)
  })
  parser.on('closetag', () => {
    stack.pop()
  })
  const text = (value: string) => {
    const current = stack.at(-1)
    if (current) current.text += value
  }
  parser.on('text', text)
  parser.on('cdata', text)
  try {
    parser.write(decodeXmlText(bytes)).close()
  } catch (error) {
    throw new AdobeRgbTableError('invalid-xmp-xml', String(error))
  }
  if (!root) throw new AdobeRgbTableError('invalid-xmp-xml')
  return root
}

function simpleValue(node: Element): string {
  if (node.children.length)
    throw new AdobeRgbTableError('invalid-xmp-property', node.tag.local)
  return node.text
}

function propertyValue(node: Element): string | undefined {
  if (
    (node.tag.local === 'Name' || node.tag.local === 'Group') &&
    node.children.length
  ) {
    const alt = node.children.find((child) => isElement(child, RDF_NS, 'Alt'))
    const item = alt?.children.find(
      (child) =>
        isElement(child, RDF_NS, 'li') &&
        child.tag.attributes['xml:lang']?.value.toLowerCase() === 'x-default',
    )
    return item ? simpleValue(item) : undefined
  }
  return simpleValue(node)
}

function propertyKey(local: string): string | undefined {
  if (local === 'Name' || local === 'Group' || local === 'RGBTable')
    return local
  if (/^Table_[a-fA-F0-9]{32}$/.test(local)) return local.toLowerCase()
  return undefined
}

function readProperties(root: Element): Map<string, string> {
  const roots = isElement(root, XMP_NS, 'xmpmeta') ? root.children : [root]
  const rdf = roots.filter((node) => isElement(node, RDF_NS, 'RDF'))
  if (rdf.length !== 1) throw new AdobeRgbTableError('invalid-xmp-rdf')
  const properties = new Map<string, string>()
  const store = (key: string, value: string) => {
    if (properties.has(key))
      throw new AdobeRgbTableError('duplicate-xmp-property', key)
    properties.set(key, value)
  }
  let subject: string | undefined
  for (const desc of rdf[0].children.filter((n) =>
    isElement(n, RDF_NS, 'Description'),
  )) {
    const attrs = Object.values(desc.tag.attributes)
    const about =
      attrs.find((attr) => attr.uri === RDF_NS && attr.local === 'about')
        ?.value ?? ''
    if (subject !== undefined && subject !== about)
      throw new AdobeRgbTableError('multiple-xmp-subjects')
    subject = about
    for (const attr of attrs) {
      const key = attr.uri === CRS_NS && propertyKey(attr.local)
      if (key) store(key, attr.value)
    }
    for (const child of desc.children) {
      const key = child.tag.uri === CRS_NS && propertyKey(child.tag.local)
      if (key) {
        const value = propertyValue(child)
        if (value !== undefined) store(key, value)
      }
    }
  }
  return properties
}

/** dng_big_table.cpp, WriteToXMP: resolve the property identified by RGBTable. */
export async function readAdobeXmp(bytes: Uint8Array) {
  const properties = readProperties(parseXml(bytes))
  const fingerprint = properties.get('RGBTable')?.trim().toLowerCase()
  if (!fingerprint) throw new AdobeRgbTableError('missing-rgbtable-md5')
  if (!/^[\da-f]{32}$/.test(fingerprint))
    throw new AdobeRgbTableError('invalid-rgbtable-md5')
  const payload = properties.get(`table_${fingerprint}`)
  if (payload === undefined)
    throw new AdobeRgbTableError('missing-referenced-table', fingerprint)
  const stream = await decodeAdobeTableText(payload)
  if (adobeTableFingerprint(stream) !== fingerprint)
    throw new AdobeRgbTableError('rgbtable-md5-mismatch', fingerprint)
  return {
    table: decodeAdobeRgbTable(stream),
    fingerprint,
    name: properties.get('Name'),
    group: properties.get('Group'),
  }
}
