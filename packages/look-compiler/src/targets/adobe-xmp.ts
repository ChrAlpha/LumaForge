import { adobeTableFingerprint } from './adobe-md5'
import type { AdobeRgbTable } from './adobe-rgbtable'
import { AdobeRgbTableError, encodeAdobeRgbTable } from './adobe-rgbtable'
import { encodeAdobeTableText } from './adobe-table-text'

export const XMP_NS = 'adobe:ns:meta/'
export const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
export const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/'

function escapeText(text: string): string {
  // XML 1.0 §2.2. A numeric reference preserves CR across XML end-of-line handling.
  for (const character of text) {
    const n = character.codePointAt(0)!
    if (
      (n < 32 && n !== 9 && n !== 10 && n !== 13) ||
      (n >= 0xD800 && n <= 0xDFFF) ||
      n === 0xFFFE ||
      n === 0xFFFF
    )
      throw new AdobeRgbTableError('invalid-xmp-text')
  }
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#xD;')
}

// Camera Raw Create Profile flags and lang-alt wrapper:
// https://github.com/pch/rawmakase/blob/main/docs/lightroom-profiles.md#camera-raws-create-profile
// https://github.com/MariuzM/learning-archive/blob/main/lut-to-lightroom-camera-profile/src/xmp.zig
// The fingerprint-keyed attribute is also read by https://github.com/mvimercati/xmp2cube
export function writeAdobeXmp(
  table: Omit<AdobeRgbTable, 'minAmount' | 'maxAmount' | 'flags'>,
  name: string,
  group: string,
): Uint8Array<ArrayBuffer> {
  const stream = encodeAdobeRgbTable({
    ...table,
    minAmount: 0,
    maxAmount: 2,
    flags: 0,
  })
  const digest = adobeTableFingerprint(stream).toUpperCase()
  const xml = `<x:xmpmeta xmlns:x="${XMP_NS}">
 <rdf:RDF xmlns:rdf="${RDF_NS}">
  <rdf:Description rdf:about="" xmlns:crs="${CRS_NS}"
   crs:PresetType="Look" crs:UUID="${digest}"
   crs:SupportsAmount="True" crs:SupportsColor="True" crs:SupportsMonochrome="True"
   crs:SupportsHighDynamicRange="True" crs:SupportsNormalDynamicRange="True"
   crs:SupportsSceneReferred="True" crs:SupportsOutputReferred="True"
   crs:RGBTable="${digest}"
   crs:Table_${digest}="${encodeAdobeTableText(stream)}">
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${escapeText(name)}</rdf:li></rdf:Alt></crs:Name>
   <crs:Group><rdf:Alt><rdf:li xml:lang="x-default">${escapeText(group)}</rdf:li></rdf:Alt></crs:Group>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`
  return new TextEncoder().encode(xml)
}
