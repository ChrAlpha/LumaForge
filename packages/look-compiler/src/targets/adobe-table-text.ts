import { AdobeRgbTableError, maxAdobeTableBytes } from './adobe-rgbtable'

// DNG SDK 1.7.1, dng_big_table.cpp: EncodeAsString / ASCIItoBinary.
// Each little-endian word has its least significant base85 digit first.
const alphabet =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#"

function base85Length(bytes: number): number {
  return bytes + Math.ceil(bytes / 4)
}

// dng_big_table.cpp, EncodeAsBinary: the four-byte size precedes a zlib
// stream with a destination capacity of n + floor(n / 256) + 64 bytes.
const maxFrameBytes =
  4 + maxAdobeTableBytes + Math.floor(maxAdobeTableBytes / 256) + 64
export const maxTableTextLength = base85Length(maxFrameBytes)

export function encodeAdobeBase85(bytes: Uint8Array): string {
  const ascii = new Uint8Array(base85Length(bytes.length))
  let written = 0
  for (let start = 0; start < bytes.length; start += 4) {
    const count = Math.min(4, bytes.length - start)
    let word = 0
    for (let i = count - 1; i >= 0; i--) word = word * 256 + bytes[start + i]
    for (let i = 0; i <= count; i++) {
      ascii[written++] = alphabet.charCodeAt(word % 85)
      word = Math.floor(word / 85)
    }
  }
  return new TextDecoder().decode(ascii)
}

export function decodeAdobeBase85(text: string): Uint8Array<ArrayBuffer> {
  const digits = text.replace(/[ \t\r\n]/g, '')
  if (digits.length % 5 === 1)
    throw new AdobeRgbTableError('invalid-base85-length')
  const bytes = new Uint8Array(digits.length - Math.ceil(digits.length / 5))
  let written = 0
  for (let start = 0; start < digits.length; start += 5) {
    const count = Math.min(5, digits.length - start)
    let word = 0
    for (let i = count - 1; i >= 0; i--) {
      const digit = alphabet.indexOf(digits[start + i])
      if (digit < 0) throw new AdobeRgbTableError('invalid-base85-character')
      word = word * 85 + digit
    }
    if (word >= 256 ** (count - 1))
      throw new AdobeRgbTableError('invalid-base85-value')
    for (let i = 1; i < count; i++) {
      bytes[written++] = word & 255
      word >>>= 8
    }
  }
  return bytes
}

// dng_big_table.cpp: EncodeAsBinary prefixes the zlib stream with the LE
// uncompressed size. RFC 1950 and RFC 1951 §3.2.4 define the zlib wrapper
// and byte-aligned stored blocks, including one's-complement block lengths.
export function encodeAdobeTableText(bytes: Uint8Array): string {
  const blockSize = 65535
  const blocks = Math.max(1, Math.ceil(bytes.length / blockSize))
  const framed = new Uint8Array(4 + 2 + blocks * 5 + bytes.length + 4)
  const view = new DataView(framed.buffer)
  view.setUint32(0, bytes.length, true)
  view.setUint16(4, 0x7801)
  let position = 6
  for (let block = 0; block < blocks; block++) {
    const payload = bytes.subarray(block * blockSize, (block + 1) * blockSize)
    framed[position] = block === blocks - 1 ? 1 : 0
    view.setUint16(position + 1, payload.length, true)
    view.setUint16(position + 3, 65535 - payload.length, true)
    framed.set(payload, position + 5)
    position += 5 + payload.length
  }
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  view.setUint32(position, b * 65536 + a)
  return encodeAdobeBase85(framed)
}

export async function decodeAdobeTableText(
  text: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (text.length > maxTableTextLength)
    throw new AdobeRgbTableError('table-text-too-long')
  const frame = decodeAdobeBase85(text)
  if (frame.length < 4) throw new AdobeRgbTableError('truncated-zlib-frame')
  const size = new DataView(frame.buffer).getUint32(0, true)
  if (size > maxAdobeTableBytes)
    throw new AdobeRgbTableError('invalid-table-length')
  const result = new Uint8Array(size)
  const reader = new Blob([frame.subarray(4)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader()
  let position = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > size - position) {
        await reader.cancel()
        throw new AdobeRgbTableError('table-length-mismatch')
      }
      result.set(value, position)
      position += value.length
    }
  } catch (error) {
    if (error instanceof AdobeRgbTableError) throw error
    throw new AdobeRgbTableError('invalid-zlib', String(error))
  } finally {
    reader.releaseLock()
  }
  if (position !== size) throw new AdobeRgbTableError('table-length-mismatch')
  return result
}
