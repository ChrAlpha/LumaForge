import { AdobeRgbTableError, maxAdobeTableBytes } from './adobe-rgbtable'

// DNG SDK 1.7.1, dng_big_table.cpp: EncodeAsString / ASCIItoBinary.
// Each little-endian word has its least significant base85 digit first.
const alphabet =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#"
const digitCodes = Uint8Array.from(alphabet, (digit) => digit.charCodeAt(0))
/** Each ASCII code's digit; 255 marks a code outside the alphabet. */
const digitValues = new Uint8Array(128).fill(255)
for (let digit = 0; digit < alphabet.length; digit++)
  digitValues[alphabet.charCodeAt(digit)] = digit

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
  let start = 0
  for (; start + 4 <= bytes.length; start += 4) {
    // Dividing the high half first keeps every quotient and rest in int32.
    const high = bytes[start + 2] | (bytes[start + 3] << 8)
    const highQuotient = (high / 85) | 0
    const rest =
      (high - highQuotient * 85) * 65536 +
      (bytes[start] | (bytes[start + 1] << 8))
    let word = (rest / 85) | 0
    ascii[written++] = digitCodes[rest - word * 85]
    word += highQuotient * 65536
    for (let i = 0; i < 4; i++) {
      const next = (word / 85) | 0
      ascii[written++] = digitCodes[word - next * 85]
      word = next
    }
  }
  if (start < bytes.length) {
    const count = bytes.length - start
    let word = 0
    for (let i = count - 1; i >= 0; i--) word = word * 256 + bytes[start + i]
    for (let i = 0; i <= count; i++) {
      const next = Math.floor(word / 85)
      ascii[written++] = digitCodes[word - next * 85]
      word = next
    }
  }
  return new TextDecoder().decode(ascii)
}

const encoder = new TextEncoder()

export function decodeAdobeBase85(text: string): Uint8Array<ArrayBuffer> {
  // ASCII text encodes byte for byte; any other character is not a digit.
  // Digits overwrite the codes in place, never ahead of the code read.
  const digits = new Uint8Array(text.length)
  const ascii = encoder.encodeInto(text, digits).read === text.length
  let length = 0
  for (let i = 0; i < text.length; i++) {
    const code = ascii ? digits[i] : text.charCodeAt(i)
    if (code === 32 || code === 9 || code === 13 || code === 10) continue
    digits[length++] = code < 128 ? digitValues[code] : 255
  }
  if (length % 5 === 1) throw new AdobeRgbTableError('invalid-base85-length')
  const bytes = new Uint8Array(length - Math.ceil(length / 5))
  let written = 0
  let start = 0
  // Digits are below 85 and an invalid character is 255, so a group's
  // digits OR above 127 exactly when one of them is invalid.
  for (; start + 5 <= length; start += 5) {
    const d0 = digits[start]
    const d1 = digits[start + 1]
    const d2 = digits[start + 2]
    const d3 = digits[start + 3]
    const d4 = digits[start + 4]
    if ((d0 | d1 | d2 | d3 | d4) > 127)
      throw new AdobeRgbTableError('invalid-base85-character')
    const word = d0 + 85 * (d1 + 85 * (d2 + 85 * (d3 + 85 * d4)))
    if (word >= 2 ** 32) throw new AdobeRgbTableError('invalid-base85-value')
    bytes[written++] = word
    bytes[written++] = word >>> 8
    bytes[written++] = word >>> 16
    bytes[written++] = word >>> 24
  }
  if (start < length) {
    const count = length - start
    let word = 0
    for (let i = count - 1; i >= 0; i--) {
      const digit = digits[start + i]
      if (digit === 255)
        throw new AdobeRgbTableError('invalid-base85-character')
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

// RFC 1950 §8.2. Over a run of zlib's NMAX (5552) bytes both sums stay
// below 2^32, so reducing once per run gives the same checksum.
function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let start = 0; start < bytes.length; start += 5552) {
    const end = Math.min(bytes.length, start + 5552)
    for (let i = start; i < end; i++) {
      a += bytes[i]
      b += a
    }
    a %= 65521
    b %= 65521
  }
  return b * 65536 + a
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
  view.setUint32(position, adler32(bytes))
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
