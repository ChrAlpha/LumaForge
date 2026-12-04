// RFC 1321 §3.4. The integer constants are part of the algorithm and must
// be identical on every engine.
const constants = Int32Array.from([
  0xD76AA478, 0xE8C7B756, 0x242070DB, 0xC1BDCEEE, 0xF57C0FAF, 0x4787C62A,
  0xA8304613, 0xFD469501, 0x698098D8, 0x8B44F7AF, 0xFFFF5BB1, 0x895CD7BE,
  0x6B901122, 0xFD987193, 0xA679438E, 0x49B40821, 0xF61E2562, 0xC040B340,
  0x265E5A51, 0xE9B6C7AA, 0xD62F105D, 0x02441453, 0xD8A1E681, 0xE7D3FBC8,
  0x21E1CDE6, 0xC33707D6, 0xF4D50D87, 0x455A14ED, 0xA9E3E905, 0xFCEFA3F8,
  0x676F02D9, 0x8D2A4C8A, 0xFFFA3942, 0x8771F681, 0x6D9D6122, 0xFDE5380C,
  0xA4BEEA44, 0x4BDECFA9, 0xF6BB4B60, 0xBEBFBC70, 0x289B7EC6, 0xEAA127FA,
  0xD4EF3085, 0x04881D05, 0xD9D4D039, 0xE6DB99E5, 0x1FA27CF8, 0xC4AC5665,
  0xF4292244, 0x432AFF97, 0xAB9423A7, 0xFC93A039, 0x655B59C3, 0x8F0CCC92,
  0xFFEFF47D, 0x85845DD1, 0x6FA87E4F, 0xFE2CE6E0, 0xA3014314, 0x4E0811A1,
  0xF7537E82, 0xBD3AF235, 0x2AD7D2BB, 0xEB86D391,
])
const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
/** The message word each step reads. */
const stepWords = Uint8Array.from(
  { length: 64 },
  (_, i) => [i, 5 * i + 1, 3 * i + 5, 7 * i][i >>> 4] % 16,
)

// Every word stays a signed int32: `| 0` after an addition is the sum
// modulo 2^32, and a rotation only reads the low 32 bits.
const words = new Int32Array(16)
const rotate = (sum: number, shift: number) =>
  (sum << shift) | (sum >>> (32 - shift))

function compress(state: Int32Array, bytes: Uint8Array, offset: number) {
  for (let j = 0; j < 16; j++, offset += 4)
    words[j] =
      bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)
  let a = state[0]
  let b = state[1]
  let c = state[2]
  let d = state[3]
  for (let i = 0; i < 16; i++) {
    const sum = (a + ((b & c) | (~b & d)) + constants[i] + words[i]) | 0
    a = d
    d = c
    c = b
    b = (b + rotate(sum, shifts[i & 3])) | 0
  }
  for (let i = 16; i < 32; i++) {
    const sum =
      (a + ((b & d) | (c & ~d)) + constants[i] + words[stepWords[i]]) | 0
    a = d
    d = c
    c = b
    b = (b + rotate(sum, shifts[4 + (i & 3)])) | 0
  }
  for (let i = 32; i < 48; i++) {
    const sum = (a + (b ^ c ^ d) + constants[i] + words[stepWords[i]]) | 0
    a = d
    d = c
    c = b
    b = (b + rotate(sum, shifts[8 + (i & 3)])) | 0
  }
  for (let i = 48; i < 64; i++) {
    const sum = (a + (c ^ (b | ~d)) + constants[i] + words[stepWords[i]]) | 0
    a = d
    d = c
    c = b
    b = (b + rotate(sum, shifts[12 + (i & 3)])) | 0
  }
  state[0] = (state[0] + a) | 0
  state[1] = (state[1] + b) | 0
  state[2] = (state[2] + c) | 0
  state[3] = (state[3] + d) | 0
}

const hex = Array.from({ length: 256 }, (_, byte) =>
  byte.toString(16).padStart(2, '0'),
)

/** DNG SDK 1.7.1, dng_big_table.cpp, ComputeFingerprint: MD5 of the LE stream. */
export function adobeTableFingerprint(bytes: Uint8Array): string {
  const state = Int32Array.from([
    0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476,
  ])
  const whole = bytes.length - (bytes.length % 64)
  for (let block = 0; block < whole; block += 64) compress(state, bytes, block)
  // The message ends with 0x80, zeros, and its bit length as a LE 64-bit word.
  const tail = new Uint8Array(bytes.length - whole + 9 > 64 ? 128 : 64)
  tail.set(bytes.subarray(whole))
  tail[bytes.length - whole] = 0x80
  new DataView(tail.buffer).setBigUint64(
    tail.length - 8,
    BigInt(bytes.length) * 8n,
    true,
  )
  for (let block = 0; block < tail.length; block += 64)
    compress(state, tail, block)
  let digest = ''
  for (const word of state)
    for (let shift = 0; shift < 32; shift += 8)
      digest += hex[(word >>> shift) & 255]
  return digest
}
