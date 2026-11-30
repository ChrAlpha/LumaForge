import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { readAdobeXmp } from '../index'
import {
  adobeXmpVectorSha256,
  writeAdobeXmpVector,
} from '../testing/adobe-xmp-vector'
import { adobeTableFingerprint } from './adobe-md5'
import type { AdobeRgbTable } from './adobe-rgbtable'
import { encodeAdobeRgbTable } from './adobe-rgbtable'
import { encodeAdobeBase85, encodeAdobeTableText } from './adobe-table-text'
import { CRS_NS, RDF_NS, writeAdobeXmp, XMP_NS } from './adobe-xmp'
import { hasAdobeXmpPrefix } from './adobe-xmp-packet'

const table: AdobeRgbTable = {
  dimensions: 1,
  divisions: 3,
  samples: new Uint16Array([1, 31, 76, 983, 555, 12345, 42566, 3001, 60200]),
  primaries: 'adobe-rgb',
  gamma: 'rec2020-sdk',
  gamut: 'extend',
  minAmount: 0.25,
  maxAmount: 1.5,
  flags: 1,
}
const stream = encodeAdobeRgbTable(table)
const fingerprint = adobeTableFingerprint(stream)
const encoded = encodeAdobeTableText(stream)
const tableKey = `Table_${fingerprint}`
const referenceAttribute = `c:RGBTable="${fingerprint}"`
const tableAttribute = `c:${tableKey}="${encoded}"`
const profileAttributes = `${referenceAttribute} ${tableAttribute}`

function packet(attributes: string, children = ''): Uint8Array {
  return new TextEncoder().encode(`<?xpacket begin=""?>
   <meta:xmpmeta xmlns:meta="${XMP_NS}">
    <r:RDF xmlns:r="${RDF_NS}">
     <r:Description xmlns:c="${CRS_NS}" r:about="" ${attributes}>${children}</r:Description>
    </r:RDF></meta:xmpmeta><?xpacket end="w"?>`)
}

function propertyPacket(
  local: string,
  attributes: string,
  content: string,
): Uint8Array {
  const reference = local === 'RGBTable' ? '' : referenceAttribute
  const table = local === tableKey ? '' : tableAttribute
  return packet(
    `${reference} ${table}`,
    `<c:${local} ${attributes}>${content}</c:${local}>`,
  )
}

function splitPacket(first: string, second: string, between = ''): Uint8Array {
  return new TextEncoder()
    .encode(`<r:RDF xmlns:r="${RDF_NS}" xmlns:c="${CRS_NS}">
    <r:Description ${first} ${referenceAttribute}/>${between}
    <r:Description ${second} ${tableAttribute}/></r:RDF>`)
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
    expect(await readAdobeXmp(bytes)).toMatchObject({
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
    expect(await readAdobeXmp(bytes)).toMatchObject({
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
        primaries: 'srgb',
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
        const points = Array.from(`\uFEFF${xml}`)
        bytes = Buffer.alloc(4 * points.length)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
        points.forEach((point, i) =>
          view.setUint32(4 * i, point.codePointAt(0)!, little),
        )
      } else {
        bytes = Buffer.from(`\uFEFF${xml}`, 'utf16le')
        if (!little) bytes.swap16()
      }
      expect((await readAdobeXmp(bytes)).name).toBe('Color 🌿')
    },
  )

  it('requires one RDF root', async () => {
    for (const document of [
      '<other/>',
      `<x:xmpmeta xmlns:x="${XMP_NS}" xmlns:r="${RDF_NS}"><r:RDF/><r:RDF/></x:xmpmeta>`,
    ])
      await expect(
        readAdobeXmp(new TextEncoder().encode(document)),
      ).rejects.toThrow('invalid-xmp-rdf')
  })

  it('reads the legacy xapmeta wrapper by namespace', async () => {
    const xml = new TextDecoder()
      .decode(packet(profileAttributes))
      .replaceAll('meta:xmpmeta', 'meta:xapmeta')
    expect(
      (await readAdobeXmp(new TextEncoder().encode(xml))).fingerprint,
    ).toBe(fingerprint)
    await expect(
      readAdobeXmp(new TextEncoder().encode(xml.replace(XMP_NS, 'urn:other'))),
    ).rejects.toMatchObject({ code: 'invalid-xmp-rdf' })
  })

  it.each([
    [`<xapmeta xmlns="${XMP_NS}">`, true],
    [`<图:RDF xmlns:图="${RDF_NS}" xmlns:设置="${CRS_NS}">`, true],
    [
      `<RDF xmlns="${RDF_NS}"><Description xmlns:调="${CRS_NS}" 调:Table_1="`,
      true,
    ],
    [
      `<RDF xmlns="${RDF_NS}" label="${CRS_NS}"><!-- xmlns:c="${CRS_NS}" -->`,
      false,
    ],
    [`<other xmlns:c="${CRS_NS}"><RDF xmlns="${RDF_NS}"/>`, false],
    [`<x:RDF xmlns:x="urn:other" xmlns:c="${CRS_NS}"/>`, false],
    ['<?xpacket begin=""?><x:xmpmeta xmlns:x="urn:other"/>', false],
  ])('detects packet namespaces in %s', (prefix, expected) => {
    expect(hasAdobeXmpPrefix(new TextEncoder().encode(prefix))).toBe(expected)
  })

  it('recognizes a packet when the prefix cuts a multibyte character', () => {
    const bytes = new TextEncoder().encode(`<xmpmeta xmlns="${XMP_NS}">🌿`)
    expect(hasAdobeXmpPrefix(bytes.subarray(0, -1))).toBe(true)
  })

  it('refuses a DOCTYPE declaration before reading its document', async () => {
    const xml = new TextDecoder().decode(packet(profileAttributes))
    for (const body of [xml, '<undeclared:element/>']) {
      const bytes = new TextEncoder().encode(`<!DOCTYPE profile>${body}`)
      await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
        code: 'unsupported-xmp-doctype',
      })
    }
    expect(
      (
        await readAdobeXmp(
          propertyPacket('Name', '', '<![CDATA[<!DOCTYPE profile>]]>'),
        )
      ).name,
    ).toBe('<!DOCTYPE profile>')
  })

  it('bounds the table text before base85 decoding in attribute and element form', async () => {
    // The SDK's maximum flagged 64³ frame occupies at most 1,973,905 base85 characters.
    const oversized = '~'.repeat(1_973_906)
    for (const bytes of [
      packet(`${referenceAttribute} c:${tableKey}="${oversized}"`),
      propertyPacket(tableKey, '', oversized),
    ])
      await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
        code: 'table-text-too-long',
      })
    const limit = encoded.padEnd(1_973_905, ' ')
    expect(
      (await readAdobeXmp(propertyPacket(tableKey, '', limit))).fingerprint,
    ).toBe(fingerprint)
  })

  it('reads the largest flagged table with stored and platform-compressed zlib blocks', async () => {
    const divisions = 64
    const data = createHash('shake256', { outputLength: 6 * divisions ** 3 })
      .update('RGBTable')
      .digest()
    const samples = new Uint16Array(
      data.buffer,
      data.byteOffset,
      data.length / 2,
    )
    const stream = encodeAdobeRgbTable({
      ...table,
      dimensions: 3,
      divisions,
      samples,
    })
    const digest = adobeTableFingerprint(stream)
    const frame = Buffer.concat([Buffer.alloc(4), deflateSync(stream)])
    frame.writeUInt32LE(stream.length)
    for (const text of [
      encodeAdobeTableText(stream),
      encodeAdobeBase85(frame),
    ]) {
      const profile = await readAdobeXmp(
        packet(`c:RGBTable="${digest}" c:Table_${digest}="${text}"`),
      )
      expect(profile.fingerprint).toBe(digest)
      expect(profile.table.flags).toBe(1)
      expect(Buffer.from(profile.table.samples.buffer).equals(data)).toBe(true)
    }
  })

  it.each([
    ['', ''],
    ['', 'r:about=""'],
    ['r:about=""', 'r:about=""'],
    ['r:about="urn:profile"', 'r:about="urn:profile"'],
  ])(
    'reads a shared subject split over descriptions (%#)',
    async (first, second) => {
      expect((await readAdobeXmp(splitPacket(first, second))).table).toEqual(
        table,
      )
    },
  )

  it.each([
    ['r:ID="first"', 'r:ID="second"', 'unsupported-rdf-id'],
    ['r:nodeID="first"', 'r:nodeID="second"', 'unsupported-rdf-node-id'],
    ['r:about="urn:first"', 'r:about="urn:second"', 'multiple-xmp-subjects'],
    ['', 'r:about="urn:second"', 'multiple-xmp-subjects'],
  ])(
    'refuses unsupported subject identification (%#)',
    async (first, second, code) => {
      await expect(
        readAdobeXmp(splitPacket(first, second)),
      ).rejects.toMatchObject({ code })
    },
  )

  it('requires descriptions and XML whitespace directly inside RDF', async () => {
    await expect(
      readAdobeXmp(splitPacket('', '', '<c:Other/>')),
    ).rejects.toMatchObject({ code: 'invalid-xmp-rdf' })
    await expect(
      readAdobeXmp(splitPacket('', '', 'stray text')),
    ).rejects.toMatchObject({ code: 'unexpected-xmp-text' })
    await expect(
      readAdobeXmp(packet(profileAttributes, '<![CDATA[\u00A0]]>')),
    ).rejects.toMatchObject({ code: 'unexpected-xmp-text' })
  })

  it('refuses a split relative subject under different XML bases', async () => {
    const bytes = splitPacket(
      'r:about="profile" xml:base="https://example.org/first/"',
      'r:about="profile" xml:base="https://example.org/second/"',
    )
    await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
      code: 'unsupported-xml-base',
    })
  })

  it.each(['meta:xmpmeta', 'meta:xapmeta', 'r:RDF', 'r:Description'])(
    'refuses xml:base on %s even when the base is empty',
    async (tag) => {
      const xml = new TextDecoder().decode(packet(profileAttributes))
      const wrapper =
        tag === 'meta:xapmeta' ? xml.replaceAll('meta:xmpmeta', tag) : xml
      const bytes = new TextEncoder().encode(
        wrapper.replace(`<${tag} `, `<${tag} xml:base="" `),
      )
      await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
        code: 'unsupported-xml-base',
      })
    },
  )

  it('refuses an inherited base on a nested RDF description', async () => {
    const bytes = packet(
      profileAttributes,
      '<c:Parameters xml:base="sub/"><r:Description/></c:Parameters>',
    )
    await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
      code: 'unsupported-xml-base',
    })
  })

  it('reads a relative subject when only a sibling or label supplies an XML base', async () => {
    const bytes = splitPacket(
      'r:about="profile" c:base="first/"',
      'r:about="profile" c:base="second/"',
      '<r:Description r:about="profile"><c:Name xml:base="labels/">Profile</c:Name></r:Description>',
    )
    expect(await readAdobeXmp(bytes)).toMatchObject({
      fingerprint,
      name: 'Profile',
    })
  })

  describe.each([
    ['RGBTable', fingerprint],
    [tableKey, encoded],
    ['PresetType', 'Look'],
    ['Name', 'Profile name'],
    ['Group', 'Profile group'],
  ])('literal property %s', (local, content) => {
    it.each([
      ['r:resource="urn:profile"', 'unsupported-rdf-resource'],
      ['r:parseType="Resource"', 'unsupported-rdf-parse-type'],
    ])('refuses %s even with a valid text value', async (attribute, code) => {
      await expect(
        readAdobeXmp(propertyPacket(local, attribute, content)),
      ).rejects.toMatchObject({ code })
    })
    it('refuses an element in place of literal text', async () => {
      await expect(
        readAdobeXmp(propertyPacket(local, '', '<c:other/>')),
      ).rejects.toMatchObject({ code: 'invalid-xmp-property' })
    })
  })

  it.each(['Name', 'Group'])(
    'validates every lang-alt item in %s',
    async (local) => {
      for (const [content, code] of [
        ['<r:Alt r:parseType="Resource"/>', 'unsupported-rdf-parse-type'],
        [
          '<r:Alt><r:li xml:lang="de" r:resource="urn:value"/></r:Alt>',
          'unsupported-rdf-resource',
        ],
        [
          '<r:Alt><r:li xml:lang="x-default"><c:other/></r:li></r:Alt>',
          'invalid-xmp-property',
        ],
        ['<r:Alt><r:other/></r:Alt>', 'invalid-xmp-property'],
        [
          '<r:Alt><r:li>missing language</r:li></r:Alt>',
          'invalid-xmp-property',
        ],
        ['<r:Alt/><r:Alt/>', 'invalid-xmp-property'],
        ['mixed<r:Alt/>', 'unexpected-xmp-text'],
        ['<r:Alt>mixed</r:Alt>', 'unexpected-xmp-text'],
        [
          '<r:Alt><r:li xml:lang="x-default"/><r:li xml:lang="X-DEFAULT">Another</r:li></r:Alt>',
          'duplicate-x-default',
        ],
      ]) {
        await expect(
          readAdobeXmp(propertyPacket(local, '', content)),
        ).rejects.toMatchObject({ code })
      }
    },
  )

  it('reads a literal label and an alternative without a default', async () => {
    const bytes = packet(
      profileAttributes,
      '<c:Name> Name </c:Name><c:Group><r:Alt><r:li xml:lang="en">Group</r:li></r:Alt></c:Group>',
    )
    expect(await readAdobeXmp(bytes)).toMatchObject({
      name: ' Name ',
      group: undefined,
      fingerprint,
    })
  })

  it('accepts an omitted preset type or an explicit literal Look', async () => {
    for (const bytes of [
      packet(profileAttributes),
      packet(`${profileAttributes} c:PresetType="Look"`),
      propertyPacket('PresetType', '', 'Look'),
    ])
      expect((await readAdobeXmp(bytes)).fingerprint).toBe(fingerprint)
  })

  it.each(['Normal', '', 'look', ' Look '])(
    'refuses the preset type %j in attribute and element form',
    async (type) => {
      for (const bytes of [
        packet(`${profileAttributes} c:PresetType="${type}"`),
        propertyPacket('PresetType', '', type),
      ])
        await expect(readAdobeXmp(bytes)).rejects.toMatchObject({
          code: 'unsupported-preset-type',
        })
    },
  )

  it('refuses labels XML 1.0 cannot represent', () => {
    expect(() => writeAdobeXmp(table, String.fromCharCode(0), '')).toThrow(
      'invalid-xmp-text',
    )
    expect(() => writeAdobeXmp(table, '', String.fromCharCode(0xD801))).toThrow(
      'invalid-xmp-text',
    )
  })
})
