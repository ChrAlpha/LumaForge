import { Buffer } from 'node:buffer'
import { deflateSync, inflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { maxAdobeTableBytes } from './adobe-rgbtable'
import {
  decodeAdobeBase85,
  decodeAdobeTableText,
  encodeAdobeBase85,
  encodeAdobeTableText,
} from './adobe-table-text'

describe('adobe text transport', () => {
  it.each([
    [[], ''],
    [[0], '00'],
    [[255], '03'],
    [[0, 1], '130'],
    [[0, 0, 1], '1690'],
    [[255, 255, 255, 255], '0cSn%'],
  ] as const)('encodes LE words and partial groups %j', (input, encoded) => {
    const bytes = Uint8Array.from(input)
    expect(encodeAdobeBase85(bytes)).toBe(encoded)
    expect(decodeAdobeBase85(encoded)).toEqual(bytes)
  })
  it.each([
    ['0', 'invalid-base85-length'],
    ['00~', 'invalid-base85-character'],
    ['#####', 'invalid-base85-value'],
    ['##', 'invalid-base85-value'],
  ])('refuses malformed group %j', (value, reason) => {
    expect(() => decodeAdobeBase85(value)).toThrow(reason)
  })
  it.each([0, 1, 65534, 65535, 65536, 131070, 131071])(
    'writes a valid deterministic zlib stream for %i bytes',
    async (size) => {
      const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251)
      const text = encodeAdobeTableText(bytes)
      const frame = decodeAdobeBase85(text)
      const view = new DataView(frame.buffer)
      expect(view.getUint32(0, true)).toBe(size)
      expect(view.getUint16(4)).toBe(0x7801)
      let position = 6
      let remaining = size
      do {
        const length = Math.min(remaining, 65535)
        expect(frame[position]).toBe(remaining <= 65535 ? 1 : 0)
        expect(view.getUint16(position + 1, true)).toBe(length)
        expect(view.getUint16(position + 3, true)).toBe(65535 - length)
        remaining -= length
        position += 5 + length
      } while (remaining)
      expect(position + 4).toBe(frame.length)
      expect(inflateSync(frame.subarray(4)).equals(bytes)).toBe(true)
      expect(Buffer.from(await decodeAdobeTableText(text)).equals(bytes)).toBe(
        true,
      )
    },
  )
  it('reads an independently compressed zlib stream with whitespace in its base85', async () => {
    const data = Buffer.from('color table '.repeat(8000))
    const frame = Buffer.concat([
      Buffer.alloc(4),
      deflateSync(data, { level: 9 }),
    ])
    frame.writeUInt32LE(data.length)
    const folded = encodeAdobeBase85(frame).replace(/.{31}/g, '$&\n')
    expect(Buffer.from(await decodeAdobeTableText(folded)).equals(data)).toBe(
      true,
    )
  })
  it('refuses truncated, corrupt, and incorrectly sized payloads', async () => {
    await expect(decodeAdobeTableText('00')).rejects.toThrow(
      'truncated-zlib-frame',
    )
    const frame = decodeAdobeBase85(encodeAdobeTableText(new Uint8Array(1024)))
    const size = new DataView(frame.buffer)
    for (const wrongSize of [1, 1025]) {
      size.setUint32(0, wrongSize, true)
      await expect(
        decodeAdobeTableText(encodeAdobeBase85(frame)),
      ).rejects.toThrow('table-length-mismatch')
    }
    size.setUint32(0, maxAdobeTableBytes + 1, true)
    await expect(
      decodeAdobeTableText(encodeAdobeBase85(frame)),
    ).rejects.toThrow('invalid-table-length')
    size.setUint32(0, 1024, true)
    frame[frame.length - 1] ^= 1
    await expect(
      decodeAdobeTableText(encodeAdobeBase85(frame)),
    ).rejects.toThrow('invalid-zlib')
  })
})
