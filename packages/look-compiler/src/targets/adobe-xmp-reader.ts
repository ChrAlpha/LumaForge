import type { SaxesTagNS } from 'saxes'
import { SaxesParser } from 'saxes'

import { adobeTableFingerprint } from './adobe-md5'
import { AdobeRgbTableError, decodeAdobeRgbTable } from './adobe-rgbtable'
import { decodeAdobeTableText } from './adobe-table-text'
import { CRS_NS, RDF_NS } from './adobe-xmp'
import { decodeXmlText, isXmpWrapper } from './adobe-xmp-packet'

interface Element {
  tag: SaxesTagNS
  children: Element[]
  text: string
}

function isElement(node: Element, uri: string, local: string): boolean {
  return node.tag.uri === uri && node.tag.local === local
}

function requireElementContent(node: Element): void {
  if (/[^ \t\r\n]/.test(node.text))
    throw new AdobeRgbTableError('unexpected-xmp-text', node.tag.name)
}

function parseXml(bytes: Uint8Array) {
  const crsProperties = new Set<string>()
  const stack: Element[] = []
  let root: Element | undefined
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => {
    throw new AdobeRgbTableError('unsupported-xmp-doctype')
  })
  parser.on('opentag', (tag) => {
    if (tag.uri === CRS_NS) crsProperties.add(tag.local)
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === CRS_NS) crsProperties.add(attr.local)
      if (attr.uri !== RDF_NS) continue
      if (attr.local === 'ID')
        throw new AdobeRgbTableError('unsupported-rdf-id', tag.name)
      if (attr.local === 'nodeID')
        throw new AdobeRgbTableError('unsupported-rdf-node-id', tag.name)
    }
    const node = { tag, children: [], text: '' }
    const parent = stack.at(-1)
    if (parent) parent.children.push(node)
    else root = node
    stack.push(node)
  })
  parser.on('closetag', () => {
    const node = stack.at(-1)!
    if (
      isElement(node, RDF_NS, 'RDF') ||
      isElement(node, RDF_NS, 'Description')
    ) {
      // xml:base on this element or an ancestor changes relative rdf:about values.
      if (
        stack.some((ancestor) =>
          Object.hasOwn(ancestor.tag.attributes, 'xml:base'),
        )
      )
        throw new AdobeRgbTableError('unsupported-xml-base', node.tag.name)
      requireElementContent(node)
    }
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
    if (error instanceof AdobeRgbTableError) throw error
    throw new AdobeRgbTableError('invalid-xmp-xml', String(error))
  }
  if (!root) throw new AdobeRgbTableError('invalid-xmp-xml')
  return { root, crsProperties: [...crsProperties] }
}

function checkLiteralAttributes(node: Element): void {
  for (const attr of Object.values(node.tag.attributes)) {
    if (attr.uri !== RDF_NS) continue
    if (attr.local === 'resource')
      throw new AdobeRgbTableError('unsupported-rdf-resource', node.tag.name)
    if (attr.local === 'parseType')
      throw new AdobeRgbTableError('unsupported-rdf-parse-type', node.tag.name)
  }
}

function simpleValue(node: Element): string {
  checkLiteralAttributes(node)
  if (node.children.length)
    throw new AdobeRgbTableError('invalid-xmp-property', node.tag.local)
  return node.text
}

function propertyValue(node: Element): string | undefined {
  if (
    !node.children.length ||
    (node.tag.local !== 'Name' && node.tag.local !== 'Group')
  )
    return simpleValue(node)

  checkLiteralAttributes(node)
  requireElementContent(node)
  const [alt] = node.children
  if (node.children.length !== 1 || !isElement(alt, RDF_NS, 'Alt'))
    throw new AdobeRgbTableError('invalid-xmp-property', node.tag.local)
  checkLiteralAttributes(alt)
  requireElementContent(alt)
  let value: string | undefined
  for (const item of alt.children) {
    const lang = item.tag.attributes['xml:lang']?.value
    if (!isElement(item, RDF_NS, 'li') || !lang)
      throw new AdobeRgbTableError('invalid-xmp-property', node.tag.local)
    const text = simpleValue(item)
    if (lang.toLowerCase() === 'x-default') {
      if (value !== undefined)
        throw new AdobeRgbTableError('duplicate-x-default', node.tag.local)
      value = text
    }
  }
  return value
}

function propertyKey(local: string): string | undefined {
  if (
    local === 'Name' ||
    local === 'Group' ||
    local === 'RGBTable' ||
    local === 'PresetType'
  )
    return local
  if (/^Table_[a-fA-F0-9]{32}$/.test(local)) return local.toLowerCase()
  return undefined
}

function readProperties(root: Element): Map<string, string | undefined> {
  const roots = isXmpWrapper(root.tag) ? root.children : [root]
  const rdf = roots.filter((node) => isElement(node, RDF_NS, 'RDF'))
  if (rdf.length !== 1) throw new AdobeRgbTableError('invalid-xmp-rdf')
  const properties = new Map<string, string | undefined>()
  const store = (key: string, value: string | undefined) => {
    if (properties.has(key))
      throw new AdobeRgbTableError('duplicate-xmp-property', key)
    properties.set(key, value)
  }
  let subject: string | undefined
  for (const desc of rdf[0].children) {
    if (!isElement(desc, RDF_NS, 'Description'))
      throw new AdobeRgbTableError('invalid-xmp-rdf', desc.tag.name)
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
      if (key) store(key, propertyValue(child))
    }
  }
  return properties
}

/** dng_big_table.cpp, WriteToXMP: resolve the property identified by RGBTable. */
export async function readAdobeXmp(bytes: Uint8Array) {
  const { root, crsProperties } = parseXml(bytes)
  const properties = readProperties(root)
  const presetType = properties.get('PresetType')
  if (presetType !== undefined && presetType !== 'Look')
    throw new AdobeRgbTableError('unsupported-preset-type', presetType)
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
    crsProperties,
    fingerprint,
    name: properties.get('Name'),
    group: properties.get('Group'),
  }
}
