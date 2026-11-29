// RFC 1321 §3.4. The integer constants are part of the algorithm and must
// be identical on every engine.
const constants = [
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
]
const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]

/** DNG SDK 1.7.1, dng_big_table.cpp, ComputeFingerprint: MD5 of the LE stream. */
export function adobeTableFingerprint(bytes: Uint8Array): string {
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setBigUint64(padded.length - 8, BigInt(bytes.length) * 8n, true)
  const state = new Uint32Array([
    0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476,
  ])
  for (let block = 0; block < padded.length; block += 64) {
    let [a, b, c, d] = state
    for (let i = 0; i < 64; i++) {
      const round = i >>> 4
      let word = i
      let f: number
      switch (round) {
        case 0:
          f = (b & c) | (~b & d)
          break
        case 1:
          f = (b & d) | (c & ~d)
          word = (5 * i + 1) % 16
          break
        case 2:
          f = b ^ c ^ d
          word = (3 * i + 5) % 16
          break
        default:
          f = c ^ (b | ~d)
          word = (7 * i) % 16
      }
      const sum =
        (a + f + constants[i] + view.getUint32(block + 4 * word, true)) | 0
      const shift = shifts[round * 4 + (i % 4)]
      const rotated = (sum << shift) | (sum >>> (32 - shift))
      a = d
      d = c
      c = b
      b = (b + rotated) | 0
    }
    state[0] += a
    state[1] += b
    state[2] += c
    state[3] += d
  }
  const digest = new DataView(new ArrayBuffer(16))
  state.forEach((word, i) => digest.setUint32(i * 4, word, true))
  return Array.from(new Uint8Array(digest.buffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
