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

// Enhanced Profiles pp. 6, 14–17 describes the profile kind and browser labels.
// DNG SDK dng_big_table::ReadFromXMP resolves RGBTable and its Table_<MD5>.
// https://download.adobe.com/pub/adobe/dng/dng_sdk_1_7_1_2802_20261110.zip
const decodedProperties = new Set(['PresetType', 'Name', 'Group', 'RGBTable'])
const profileProperties = new Set([
  ...decodedProperties,
  // Adobe Profiles SDK, Enhanced Profiles pp. 14–16 and 20: identification,
  // browser organization, Profile Info, applicability and the amount control.
  // https://download.adobe.com/pub/adobe/lightroom/profile-sdk/ACR_and_Lightroom_Profile_SDK.zip
  'UUID',
  'Cluster',
  'ShortName',
  'SortName',
  'Description',
  'Copyright',
  'ContactInfo',
  'CameraModelRestriction',
  'SupportsAmount',
  'SupportsColor',
  'SupportsMonochrome',
  'SupportsHighDynamicRange',
  'SupportsNormalDynamicRange',
  'SupportsSceneReferred',
  'SupportsOutputReferred',
  // Adobe XMP Part 2 §3.3: presence of settings and the writing plug-in version.
  // https://developer.adobe.com/xmp/docs/xmp-namespaces/crs/
  'HasSettings',
  'Version',
  // Selects Adobe's RAW base. parseLookRecord requires XMP provenance to
  // identify Adobe as authored_for and LumaForge's base as base_rendering.
  // https://helpx.adobe.com/camera-raw/desktop/get-started/overview-and-setup/process-versions.html
  'ProcessVersion',
])

// Enhanced Profiles p. 20 enables B&W with True. The Profiles SDK's
// Adobe_Color_example.DNG records False for the color treatment.
const neutralSettings = new Map([['ConvertToGrayscale', 'False']])

function isElement(node: Element, uri: string, local: string): boolean {
  return node.tag.uri === uri && node.tag.local === local
}

function requireElementContent(node: Element): void {
  if (/[^ \t\r\n]/.test(node.text))
    throw new AdobeRgbTableError('unexpected-xmp-text', node.tag.name)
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

function parseXml(bytes: Uint8Array) {
  const crsProperties = new Set<string>()
  const refused = new Set<string>()
  const checkSetting = (local: string, value: string | Element) => {
    const neutral = neutralSettings.get(local)
    if (neutral === undefined) return
    const actual = settingValue(value)
    if (actual !== neutral)
      refused.add(`crs:${local}=${JSON.stringify(actual)}`)
  }
  const stack: Element[] = []
  let root: Element | undefined
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => {
    throw new AdobeRgbTableError('unsupported-xmp-doctype')
  })
  parser.on('opentag', (tag) => {
    if (tag.uri === CRS_NS) crsProperties.add(tag.local)
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === CRS_NS) {
        crsProperties.add(attr.local)
        checkSetting(attr.local, attr.value)
      }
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
    if (node.tag.uri === CRS_NS) checkSetting(node.tag.local, node)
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
  return { root, crsProperties, refused }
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
  if (decodedProperties.has(local)) return local
  if (/^Table_[a-fA-F0-9]{32}$/.test(local)) return local.toLowerCase()
  return undefined
}

function settingValue(value: string | Element): string {
  if (typeof value === 'string') return value
  const rdf = Object.values(value.tag.attributes).find(
    (attr) => attr.uri === RDF_NS,
  )
  if (rdf) return `${rdf.name}=${JSON.stringify(rdf.value)}`
  if (value.children.length) return `<${value.children[0].tag.name}>`
  return value.text
}

function readProperties(root: Element): Map<string, string | undefined> {
  // The Adobe toolkit's PickBestRoot also recognizes the original xapmeta name.
  const wrapped =
    isElement(root, XMP_NS, 'xmpmeta') || isElement(root, XMP_NS, 'xapmeta')
  const roots = wrapped ? root.children : [root]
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
  const { root, crsProperties, refused } = parseXml(bytes)
  const properties = readProperties(root)
  const presetType = properties.get('PresetType')
  if (presetType !== undefined && presetType !== 'Look')
    throw new AdobeRgbTableError('unsupported-preset-type', presetType)
  const fingerprint = properties.get('RGBTable')?.trim().toLowerCase()
  if (!fingerprint) throw new AdobeRgbTableError('missing-rgbtable-md5')
  if (!/^[\da-f]{32}$/.test(fingerprint))
    throw new AdobeRgbTableError('invalid-rgbtable-md5')
  const tableKey = `table_${fingerprint}`
  const payload = properties.get(tableKey)
  if (payload === undefined)
    throw new AdobeRgbTableError('missing-referenced-table', fingerprint)
  const stream = await decodeAdobeTableText(payload)
  if (adobeTableFingerprint(stream) !== fingerprint)
    throw new AdobeRgbTableError('rgbtable-md5-mismatch', fingerprint)
  for (const local of crsProperties) {
    if (
      !profileProperties.has(local) &&
      !neutralSettings.has(local) &&
      propertyKey(local) !== tableKey
    )
      refused.add(`crs:${local}`)
  }
  return {
    table: decodeAdobeRgbTable(stream),
    crsProperties: [...crsProperties],
    unsupportedCrsProperties: [...refused].sort(),
    fingerprint,
    name: properties.get('Name'),
    group: properties.get('Group'),
  }
}
