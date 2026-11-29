import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

import {
  adobeXmpVectorSha256,
  writeAdobeXmpVector,
} from '../testing/adobe-xmp-vector'
import { adobeTableFingerprint } from './adobe-md5'
import type { AdobeRgbTable } from './adobe-rgbtable'
import { encodeAdobeRgbTable } from './adobe-rgbtable'
import { encodeAdobeTableText } from './adobe-table-text'
import { CRS_NS, RDF_NS, writeAdobeXmp, XMP_NS } from './adobe-xmp'
import { readAdobeXmp } from './adobe-xmp-reader'

const table: AdobeRgbTable = {
  dimensions: 1,
  divisions: 3,
  samples: new Uint16Array([1, 31, 76, 983, 555, 12345, 42566, 3001, 60200]),
  primaries: 'adobe-rgb',
  gamma: 'rec2020',
  gamut: 'extend',
  minAmount: 0.25,
  maxAmount: 1.5,
  flags: 1,
}
const stream = encodeAdobeRgbTable(table)
const fingerprint = adobeTableFingerprint(stream)
const encoded = encodeAdobeTableText(stream)

function packet(attributes: string, children = ''): Uint8Array {
  return new TextEncoder().encode(`<?xpacket begin=""?>
   <meta:xmpmeta xmlns:meta="${XMP_NS}">
    <r:RDF xmlns:r="${RDF_NS}">
     <r:Description xmlns:c="${CRS_NS}" r:about="" ${attributes}>${children}</r:Description>
    </r:RDF></meta:xmpmeta><?xpacket end="w"?>`)
}

describe('adobe Look XMP', () => {
  it('writes a deterministic Camera Raw Look with canonical amounts and flags', async () => {
    const name = ' <Blue> & "Green" \r🌿'
    const group = 'A & B'
    const bytes = writeAdobeXmp(table, name, group)
    const xml = new TextDecoder().decode(bytes)
    const expected = { ...table, minAmount: 0, maxAmount: 2, flags: 0 as const }
    const digest = adobeTableFingerprint(encodeAdobeRgbTable(expected))
    expect(xml).toContain('crs:PresetType="Look"')
    expect(xml).toContain(`crs:UUID="${digest.toUpperCase()}"`)
    expect(xml).toContain(`crs:RGBTable="${digest.toUpperCase()}"`)
    for (const flag of [
      'SupportsAmount',
      'SupportsColor',
      'SupportsMonochrome',
      'SupportsHighDynamicRange',
      'SupportsNormalDynamicRange',
      'SupportsSceneReferred',
      'SupportsOutputReferred',
    ])
      expect(xml).toContain(`crs:${flag}="True"`)
    expect(await readAdobeXmp(bytes)).toEqual({
      table: expected,
      name,
      group,
      fingerprint: digest,
    })
    expect(Buffer.from(bytes).equals(writeAdobeXmp(table, name, group))).toBe(
      true,
    )
  })
  it('has the cross-engine golden SHA-256 for a multiblock XMP document', () => {
    expect(
      createHash('sha256').update(writeAdobeXmpVector()).digest('hex'),
    ).toBe(adobeXmpVectorSha256)
  })
  it('reads attribute and element forms by namespace and follows the named table', async () => {
    const bytes = packet(
      'c:Name="Plain &amp; blue" c:Table_00000000000000000000000000000000="unrelated"',
      `
     <c:RGBTable>${fingerprint.toUpperCase()}</c:RGBTable>
     <c:Table_${fingerprint}><![CDATA[${encoded}]]></c:Table_${fingerprint}>
     <c:Group><r:Alt><r:li xml:lang="en">Another name</r:li><r:li xml:lang="x-default">Group</r:li></r:Alt></c:Group>`,
    )
    expect(await readAdobeXmp(bytes)).toEqual({
      table,
      fingerprint,
      name: 'Plain & blue',
      group: 'Group',
    })
  })
  it('decodes the public Neon Pink and Blue RGBTable including every node', async () => {
    // OpenSourcePhotography, CC0-1.0. The file declares Adobe XMP Core and
    // Camera Raw 10.5. The sample digest and node below were independently
    // decoded with Python struct, zlib and hashlib in red-fastest grid order.
    // https://github.com/OpenSourcePhotography/free-adobe-creative-profiles/tree/dad7fee37c155b40137a86bc37d2590cca6c6d07
    const bytes = await readFile(
      new URL('../testing/neon-pink-and-blue.xmp', import.meta.url),
    )
    const profile = await readAdobeXmp(bytes)
    expect(profile).toMatchObject({
      fingerprint: '183c0d297aced4079b528490a3d64353',
      name: 'Neon Pink and Blue',
      group: 'OpenSourcePhotography Creative',
      table: {
        dimensions: 3,
        divisions: 32,
        primaries: 'srgb-rec709',
        gamma: 'srgb',
        gamut: 'clip',
        flags: 0,
        minAmount: 0,
        maxAmount: 2,
      },
    })
    const samples = profile.table.samples
    const byteOrder = Buffer.alloc(samples.length * 2)
    samples.forEach((sample, i) => byteOrder.writeUInt16LE(sample, 2 * i))
    expect(createHash('sha256').update(byteOrder).digest('hex')).toBe(
      'a6db5127583fd37a9d58b0f51fb85e744a8a3c6a1bec3ec363c27f4a4f747078',
    )
    const node = 3 * ((3 * 32 + 2) * 32 + 1)
    expect(Array.from(samples.subarray(node, node + 3))).toEqual([
      2114, 5585, 6343,
    ])
  })
  it.each([
    ['', '', 'missing-rgbtable-md5'],
    ['c:RGBTable="!invalid"', '', 'invalid-rgbtable-md5'],
    [
      `c:RGBTable="${fingerprint}" c:Table_00000000000000000000000000000000="${encoded}"`,
      '',
      'missing-referenced-table',
    ],
    [
      `c:RGBTable="${'0'.repeat(32)}" c:Table_${'0'.repeat(32)}="${encoded}"`,
      '',
      'rgbtable-md5-mismatch',
    ],
    [
      `c:RGBTable="${fingerprint}"`,
      `<c:RGBTable>${fingerprint}</c:RGBTable>`,
      'duplicate-xmp-property',
    ],
    [
      `xmlns:w="urn:some-other-schema" w:RGBTable="${fingerprint}"`,
      '',
      'missing-rgbtable-md5',
    ],
    [
      '',
      '<c:Parameters><c:RGBTable>unrelated</c:RGBTable></c:Parameters>',
      'missing-rgbtable-md5',
    ],
    [
      '',
      '<c:RGBTable><c:Name>bad</c:Name></c:RGBTable>',
      'invalid-xmp-property',
    ],
    ['undeclared:RGBTable="value"', '', 'invalid-xmp-xml'],
    ['', '<c:Group></c:Groups>', 'invalid-xmp-xml'],
  ])(
    'refuses invalid or unreferenced properties (%#)',
    async (attrs, children, reason) => {
      await expect(readAdobeXmp(packet(attrs, children))).rejects.toThrow(
        reason,
      )
    },
  )
  it.each(['utf16le', 'utf16be', 'utf32le', 'utf32be'])(
    'honors the %s byte-order mark',
    async (encoding) => {
      const xml = new TextDecoder().decode(
        writeAdobeXmp(table, 'Color 🌿', 'A'),
      )
      const little = encoding.endsWith('le')
      let bytes: Buffer
      if (encoding.startsWith('utf32')) {
        const points = Array.from(`\uFEFF${  xml}`)
        bytes = Buffer.alloc(4 * points.length)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
        points.forEach((point, i) =>
          view.setUint32(4 * i, point.codePointAt(0)!, little),
        )
      } else {
        bytes = Buffer.from(`\uFEFF${  xml}`, 'utf16le')
        if (!little) bytes.swap16()
      }
      expect((await readAdobeXmp(bytes)).name).toBe('Color 🌿')
    },
  )

  it('requires one RDF root and a single XMP subject for the table and reference', async () => {
    for (const document of [
      '<other/>',
      `<x:xmpmeta xmlns:x="${XMP_NS}" xmlns:r="${RDF_NS}"><r:RDF/><r:RDF/></x:xmpmeta>`,
    ])
      await expect(
        readAdobeXmp(new TextEncoder().encode(document)),
      ).rejects.toThrow('invalid-xmp-rdf')
    const doc = `<r:RDF xmlns:r="${RDF_NS}" xmlns:c="${CRS_NS}">
      <r:Description r:about="first" c:RGBTable="${fingerprint}"/>
      <r:Description r:about="second" c:Table_${fingerprint}="${encoded}"/></r:RDF>`
    await expect(readAdobeXmp(new TextEncoder().encode(doc))).rejects.toThrow(
      'multiple-xmp-subjects',
    )
  })

  it('refuses labels XML 1.0 cannot represent', () => {
    expect(() => writeAdobeXmp(table, String.fromCharCode(0), '')).toThrow(
      'invalid-xmp-text',
    )
    expect(() => writeAdobeXmp(table, '', String.fromCharCode(0xD801))).toThrow(
      'invalid-xmp-text',
    )
  })
})
