import { readFile } from 'node:fs/promises'

import {
  adobeRgbTableSpace,
  createTableLook,
} from '@lumaforge/luma-color-runtime'
import {
  fingerprintLook,
  lookIdentity,
} from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import { readAdobeXmp, writeAdobeXmp } from '../index'
import { readAdobeXmpLut } from './adobe-xmp-ingest'

const profile = {
  dimensions: 3,
  divisions: 2,
  primaries: 'srgb',
  gamma: 'srgb',
  gamut: 'clip',
  samples: Uint16Array.from({ length: 24 }, (_, i) => (4093 * i + 15) % 65536),
} as const
const filename = 'Creative.xmp'

describe('adobe display table ingest', () => {
  for (const [primaries, gamut] of [
    ['srgb', 'srgb-rec709'],
    ['adobe-rgb', 'adobe-rgb'],
    ['prophoto', 'prophoto-rgb'],
    ['p3', 'display-p3'],
    ['rec2020', 'rec2020'],
  ] as const) {
    it.each([
      ['srgb', 'srgb'],
      ['gamma18', 'gamma18'],
      ['gamma22', 'gamma22'],
      ['rec2020-sdk', 'rec2020'],
      ['linear', 'linear'],
    ] as const)(
      `recovers the exact ${primaries}/%s look identity`,
      async (gamma, transfer) => {
        const parsed = await readAdobeXmpLut(
          writeAdobeXmp({ ...profile, primaries, gamma }, 'Studio', 'Film'),
          filename,
        )
        if (parsed.profileResolution.kind !== 'confirmed')
          throw new Error('Expected a confirmed table')
        const look = createTableLook(parsed, parsed.profileResolution.contract)
        if (!look.ok) throw new Error(look.issues[0].message)
        const signal = { gamut, transfer, range: 'full' } as const
        expect(adobeRgbTableSpace(look.look.contract.input)).toEqual({
          primaries,
          gamma,
        })
        const identity = lookIdentity({
          contract: { role: 'display-look', input: signal, output: signal },
          operator: {
            kind: 'table3d',
            size: 2,
            domainMin: [0, 0, 0],
            domainMax: [1, 1, 1],
            data: Float32Array.from(profile.samples, (n) => n / 65535),
          },
        })
        expect(fingerprintLook(lookIdentity(look.look))).toBe(
          fingerprintLook(identity),
        )
      },
    )
  }

  it('expands every channel of the maximum 1D table at its own coordinate', async () => {
    const n = 65
    const samples = Uint16Array.from(
      { length: n * 3 },
      (_, i) => (431 * i) % 65536,
    )
    const bytes = writeAdobeXmp(
      { ...profile, dimensions: 1, divisions: n, samples },
      'Curves',
      '',
    )
    const { size, data } = await readAdobeXmpLut(bytes, filename)
    expect(size).toBe(n)
    expect(data.length).toBe(3 * n ** 3)
    expect(
      data.every((value, i) => {
        const channel = i % 3
        const node = Math.floor(i / 3)
        const coordinate = Math.floor(node / n ** channel) % n
        return value === Math.fround(samples[3 * coordinate + channel] / 65535)
      }),
    ).toBe(true)
  })

  it('retains every node of a maximum 3D table', async () => {
    const samples = Uint16Array.from(
      { length: 3 * 64 ** 3 },
      (_, i) => (i * 307 + 19) % 65536,
    )
    const bytes = writeAdobeXmp(
      { ...profile, divisions: 64, samples },
      '64',
      '',
    )
    const { data, size } = await readAdobeXmpLut(bytes, filename)
    expect(size).toBe(64)
    expect(data.every((x, i) => x === Math.fround(samples[i] / 65535))).toBe(
      true,
    )
  })

  it('reports every extra crs property, including nested elements and attributes', async () => {
    const xml = new TextDecoder()
      .decode(writeAdobeXmp(profile, 'Studio', ''))
      .replace(
        '</rdf:Description>',
        '<crs:SomeFutureSetting crs:Exposure2012="1"><crs:ToneCurvePV2012/></crs:SomeFutureSetting><crs:SupportsFutureFlag>True</crs:SupportsFutureFlag></rdf:Description>',
      )
    const bytes = new TextEncoder().encode(xml)
    expect((await readAdobeXmp(bytes)).crsProperties).toEqual(
      expect.arrayContaining([
        'Exposure2012',
        'SomeFutureSetting',
        'ToneCurvePV2012',
        'SupportsFutureFlag',
      ]),
    )
    await expect(readAdobeXmpLut(bytes, filename)).rejects.toThrow(
      'unsupported-crs-properties: crs:Exposure2012, crs:SomeFutureSetting, crs:SupportsFutureFlag, crs:ToneCurvePV2012',
    )
  })

  it('extracts the CC0 table independently of descriptive fields and the Camera Raw base version', async () => {
    const xml = await readFile(
      new URL('../testing/neon-pink-and-blue.xmp', import.meta.url),
      'utf8',
    )
    const ingest = (text: string) =>
      readAdobeXmpLut(new TextEncoder().encode(text), filename)
    const original = await ingest(xml)
    expect(original).toMatchObject({ title: 'Neon Pink and Blue', size: 32 })
    const changed = xml
      .replace(
        'crs:ProcessVersion="10.0"',
        'crs:ProcessVersion="another version"',
      )
      .replace(
        'crs:Cluster="OpenSourcePhotography"',
        'crs:Cluster="Another set"',
      )
      .replace('crs:Copyright=""', 'crs:Copyright="Photographer"')
      .replace('crs:ContactInfo=""', 'crs:ContactInfo="Studio"')
      .replaceAll(
        '<rdf:li xml:lang="x-default"/>',
        '<rdf:li xml:lang="x-default">Label</rdf:li>',
      )
    expect(await ingest(changed)).toEqual(original)
  })

  it('checks each grayscale value in attribute and element form', async () => {
    const xml = new TextDecoder().decode(writeAdobeXmp(profile, 'Studio', ''))
    const packet = (element: string) =>
      new TextEncoder().encode(
        xml.replace('</rdf:Description>', `${element}</rdf:Description>`),
      )
    await expect(
      readAdobeXmpLut(
        packet('<crs:ConvertToGrayscale>False</crs:ConvertToGrayscale>'),
        filename,
      ),
    ).resolves.toMatchObject({ title: 'Studio' })
    const mixed = packet(
      '<crs:Description crs:ConvertToGrayscale="False" crs:Foo="test"/>' +
        '<crs:ConvertToGrayscale><![CDATA[True]]></crs:ConvertToGrayscale>',
    )
    await expect(readAdobeXmpLut(mixed, filename)).rejects.toThrow(
      'unsupported-crs-properties: crs:ConvertToGrayscale="True", crs:Foo',
    )
    for (const value of ['', 'false', '0', ' False ']) {
      await expect(
        readAdobeXmpLut(
          packet(`<crs:ConvertToGrayscale>${value}</crs:ConvertToGrayscale>`),
          filename,
        ),
      ).rejects.toThrow(`crs:ConvertToGrayscale=${JSON.stringify(value)}`)
    }
    for (const element of [
      '<crs:ConvertToGrayscale rdf:resource="urn:grayscale">False</crs:ConvertToGrayscale>',
      '<crs:ConvertToGrayscale>False<rdf:Description/></crs:ConvertToGrayscale>',
    ]) {
      await expect(readAdobeXmpLut(packet(element), filename)).rejects.toThrow(
        'crs:ConvertToGrayscale=',
      )
    }
  })

  it('keeps extend in the codec and refuses its execution by name', async () => {
    const bytes = writeAdobeXmp({ ...profile, gamut: 'extend' }, 'Extended', '')
    expect((await readAdobeXmp(bytes)).table.gamut).toBe('extend')
    await expect(readAdobeXmpLut(bytes, filename)).rejects.toMatchObject({
      code: 'unsupported-gamut-extend',
    })
  })
})
