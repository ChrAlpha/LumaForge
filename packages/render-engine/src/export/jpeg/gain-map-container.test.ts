import { createHash } from 'node:crypto'

import {
  HDR_GAIN_MAP_ALTERNATE_HEADROOM,
  HDR_GAIN_MAP_LOG2_MAX,
  HDR_GAIN_MAP_LOG2_MIN,
  HDR_GAIN_MAP_OFFSET,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import {
  assertDeliveredGainMapJpeg,
  assertGainMapJpeg,
  createGainMapContainer,
  verifyGainMapJpeg,
} from './gain-map-container'
import { createIccProfile } from './icc-profile'
import {
  planJpegMetadataInjection,
  preserveJpegMetadata,
  preserveJpegMetadataBytes,
} from './jpeg-metadata'

const APP0_JFIF = Uint8Array.of(
  0xFF,
  0xE0,
  0x00,
  0x10,
  0x4A,
  0x46,
  0x49,
  0x46,
  0x00,
  0x01,
  0x01,
  0x00,
  0x00,
  0x01,
  0x00,
  0x01,
  0x00,
  0x00,
)

/** SOI, JFIF APP0, a stand-in for the tables and scan, EOI. */
function fakeJpeg(scan: number[]) {
  return Uint8Array.from([
    0xFF,
    0xD8,
    ...APP0_JFIF,
    0xFF,
    0xDB,
    ...scan,
    0xFF,
    0xD9,
  ])
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const primary = fakeJpeg([1, 2, 3, 4, 5, 6, 7, 8])
const gainMap = fakeJpeg([9, 10, 11])
const stored = concat(primary, createGainMapContainer(gainMap))
const layout = { primaryByteLength: primary.length }
const metadata = { make: 'Test', model: 'Camera', iso: 100 }

function deliver(withMetadata: boolean) {
  return preserveJpegMetadataBytes({
    jpeg: stored,
    metadata: withMetadata ? metadata : null,
    width: 4,
    height: 2,
    gainMap: layout,
  })
}

/** The APP2 payloads of the first image, keyed by identifier. */
function app2Segments(bytes: Uint8Array) {
  const segments: Uint8Array[] = []
  let offset = 2
  while (bytes[offset] === 0xFF && bytes[offset + 1] >= 0xE0) {
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    if (bytes[offset + 1] === 0xE2) {
      segments.push(bytes.subarray(offset + 4, offset + 2 + length))
    }
    offset += 2 + length
  }
  return segments
}

function mpfTiff(bytes: Uint8Array) {
  const mpf = app2Segments(bytes).find(
    (segment) => String.fromCharCode(...segment.subarray(0, 4)) === 'MPF\0',
  )
  if (!mpf) throw new Error('no MPF segment')
  return new DataView(mpf.buffer, mpf.byteOffset + 4, mpf.byteLength - 4)
}

function readMpf(delivered: Uint8Array) {
  const view = mpfTiff(delivered)
  const ifd = view.getUint32(4)
  const primary = view.getUint32(ifd + 2 + 2 * 12 + 8)
  return {
    primarySize: view.getUint32(primary + 4),
    gainMapSize: view.getUint32(primary + 16 + 4),
    gainMapStart:
      view.byteOffset - delivered.byteOffset + view.getUint32(primary + 16 + 8),
  }
}

describe('createIccProfile', () => {
  it.each([
    [
      'sRGB',
      'srgb-rec709',
      'srgb',
      'dd0db10acbb062ebe835c7ac832cffb0710604ebcb963e9897b12c0ccd5a166f',
    ],
    [
      'BT.2020 linear',
      'rec2020',
      'linear',
      'f06b6b3124402d7fbc2528ddc2198a01a524a71c6251bc81dbaf2c73c95b0cab',
    ],
  ] as const)(
    'preserves the %s profile bytes',
    (description, gamut, transfer, digest) => {
      const profile = createIccProfile({ description, gamut, transfer })
      expect(createHash('sha256').update(profile).digest('hex')).toBe(digest)
    },
  )

  it('writes an ICC v4.4 matrix profile with a cicp tag', () => {
    const profile = createIccProfile({
      description: 'BT.2020 linear',
      gamut: 'rec2020',
      transfer: 'linear',
    })
    const view = new DataView(profile.buffer)

    expect(view.getUint32(0)).toBe(profile.length)
    expect(view.getUint32(8)).toBe(0x04_40_00_00)
    expect(String.fromCharCode(...profile.subarray(36, 40))).toBe('acsp')
    const tagCount = view.getUint32(128)
    const tags = new Map<string, Uint8Array>()
    for (let index = 0; index < tagCount; index += 1) {
      const entry = 132 + index * 12
      const signature = String.fromCharCode(
        ...profile.subarray(entry, entry + 4),
      )
      const offset = view.getUint32(entry + 4)
      tags.set(
        signature,
        profile.subarray(offset, offset + view.getUint32(entry + 8)),
      )
    }
    expect(Array.from(tags.get('cicp')!.subarray(8, 12))).toEqual([9, 8, 0, 1])
    // The primaries add up to the PCS white (D50).
    const white = [0, 0, 0]
    for (const signature of ['rXYZ', 'gXYZ', 'bXYZ']) {
      const xyz = new DataView(tags.get(signature)!.slice().buffer)
      for (let axis = 0; axis < 3; axis += 1) {
        white[axis] += xyz.getInt32(8 + axis * 4) / 65_536
      }
    }
    expect(white[0]).toBeCloseTo(0.9642, 3)
    expect(white[1]).toBeCloseTo(1, 3)
    expect(white[2]).toBeCloseTo(0.8249, 3)
  })
})

describe('gain-map JPEG delivery', () => {
  it('indexes the gain map right after the primary and its EXIF', () => {
    for (const withMetadata of [false, true]) {
      const delivered = deliver(withMetadata)
      const mpf = readMpf(delivered)
      const inserted = delivered.length - stored.length

      expect(mpf.primarySize).toBe(primary.length + inserted)
      expect(mpf.gainMapStart).toBe(mpf.primarySize)
      expect(mpf.primarySize + mpf.gainMapSize).toBe(delivered.length)
      expect(
        Array.from(delivered.subarray(mpf.gainMapStart, mpf.gainMapStart + 2)),
      ).toEqual([0xFF, 0xD8])
      expect(() => assertGainMapJpeg(delivered)).not.toThrow()
      // Everything after the inserted block is the stored bytes unchanged.
      const insertionOffset = 2 + APP0_JFIF.length
      expect(delivered.subarray(insertionOffset + inserted)).toEqual(
        stored.subarray(insertionOffset),
      )
      expect(delivered[insertionOffset + 1]).toBe(0xE1)
    }
  })

  it('records the gain map metadata the color runtime defines', () => {
    const delivered = deliver(false)
    const iso = app2Segments(
      delivered.subarray(readMpf(delivered).gainMapStart),
    ).find((payload) =>
      String.fromCharCode(...payload.subarray(0, 27)).startsWith('urn:iso'),
    )!
    const view = new DataView(iso.buffer, iso.byteOffset + 28)
    const denominator = view.getUint32(5)
    const rational = (offset: number) => view.getInt32(offset) / denominator

    expect(view.getUint8(4)).toBe(0x80 | 0x08)
    expect(rational(9)).toBe(0)
    expect(rational(13)).toBeCloseTo(HDR_GAIN_MAP_ALTERNATE_HEADROOM, 5)
    for (let channel = 0; channel < 3; channel += 1) {
      const base = 17 + channel * 20
      expect(rational(base)).toBeCloseTo(HDR_GAIN_MAP_LOG2_MIN, 5)
      expect(rational(base + 4)).toBeCloseTo(HDR_GAIN_MAP_LOG2_MAX, 5)
      expect(rational(base + 8)).toBe(1)
      expect(rational(base + 12)).toBeCloseTo(HDR_GAIN_MAP_OFFSET, 5)
      expect(rational(base + 16)).toBeCloseTo(HDR_GAIN_MAP_OFFSET, 5)
    }
  })

  it('delivers the same bytes from a Blob and verifies them by range', async () => {
    const delivered = deliver(true)
    const blob = await preserveJpegMetadata({
      jpeg: new Blob([stored as BlobPart], { type: 'image/jpeg' }),
      metadata,
      width: 4,
      height: 2,
      gainMap: layout,
    })
    const bytes = new Uint8Array(await blob.arrayBuffer())

    expect(bytes).toEqual(delivered)
    await expect(
      verifyGainMapJpeg({
        byteLength: blob.size,
        read: async (start, end) =>
          new Uint8Array(await blob.slice(start, end).arrayBuffer()),
      }),
    ).resolves.toBeUndefined()
  })

  it('verifies the delivered layout in place from the stored bytes and plan', () => {
    const plan = planJpegMetadataInjection({
      header: stored,
      fullSize: stored.length,
      metadata,
      width: 4,
      height: 2,
      gainMap: layout,
    })!
    expect(() => assertDeliveredGainMapJpeg(stored, plan)).not.toThrow()
    const exifOnly = planJpegMetadataInjection({
      header: stored,
      fullSize: stored.length,
      metadata,
      width: 4,
      height: 2,
    })!
    expect(() => assertDeliveredGainMapJpeg(stored, exifOnly)).toThrow(
      'JPEG_GAIN_MAP_VERIFICATION_FAILED',
    )
  })

  it('refuses bytes a decoder would show only as SDR', () => {
    const withoutIndex = preserveJpegMetadataBytes({
      jpeg: stored,
      metadata,
      width: 4,
      height: 2,
    })
    const delivered = deliver(false)
    const truncated = delivered.subarray(0, delivered.length - 1)
    const bareGainMap = concat(primary, gainMap)
    const misplaced = preserveJpegMetadataBytes({
      jpeg: bareGainMap,
      metadata: null,
      width: 4,
      height: 2,
      gainMap: layout,
    })

    for (const bytes of [withoutIndex, truncated, misplaced, primary]) {
      expect(() => assertGainMapJpeg(bytes)).toThrow(
        'JPEG_GAIN_MAP_VERIFICATION_FAILED',
      )
    }
  })

  describe('mP Index TIFF validation', () => {
    // The canonical big-endian fixture has three tags and two MP entries.
    const version = 10
    const imageCount = version + 12
    const entryTag = imageCount + 12
    const first = entryTag + 12 + 4
    const second = first + 16

    function verifiers(edit: (tiff: DataView) => void) {
      const bytes = deliver(true)
      edit(mpfTiff(bytes))
      const insertionOffset = 2 + APP0_JFIF.length
      const segment = bytes.subarray(
        insertionOffset,
        insertionOffset + bytes.length - stored.length,
      )
      return [
        () => assertGainMapJpeg(bytes),
        () => assertDeliveredGainMapJpeg(stored, { insertionOffset, segment }),
        () =>
          verifyGainMapJpeg({
            byteLength: bytes.length,
            read: async (start, end) => bytes.subarray(start, end),
          }),
      ]
    }

    const invalid: [string, (tiff: DataView) => void][] = [
      ['unknown byte order', (v) => v.setUint16(0, 0)],
      ['bad TIFF magic', (v) => v.setUint16(2, 41)],
      ['IFD inside the header', (v) => v.setUint32(4, 4)],
      ['truncated IFD', (v) => v.setUint32(4, v.byteLength - 2)],
      ['missing IFD entry', (v) => v.setUint16(8, 2)],
      ['unknown MPF version', (v) => v.setUint8(version + 8, 0x31)],
      ['duplicate tag', (v) => v.setUint16(imageCount, 0xB000)],
      ['wrong entry type', (v) => v.setUint16(imageCount + 2, 3)],
      ['two image-count values', (v) => v.setUint32(imageCount + 4, 2)],
      ['one image', (v) => v.setUint32(imageCount + 8, 1)],
      ['short MP entry table', (v) => v.setUint32(entryTag + 4, 16)],
      [
        'table offset past the end',
        (v) => v.setUint32(entryTag + 8, v.byteLength + 8),
      ],
      ['table overlapping the IFD', (v) => v.setUint32(entryTag + 8, 10)],
      ['unexpected next IFD', (v) => v.setUint32(entryTag + 12, 8)],
      [
        'wrong primary size',
        (v) => v.setUint32(first + 4, v.getUint32(first + 4) - 1),
      ],
      ['nonzero primary offset', (v) => v.setUint32(first + 8, 1)],
      ['wrong gain-map size', (v) => v.setUint32(second + 4, 1)],
      ['gain map past EOF', (v) => v.setUint32(second + 8, 0xFFFFFFFF)],
    ]
    it.each(invalid)(
      'refuses %s on every delivery path',
      async (_name, edit) => {
        for (const verify of verifiers(edit)) {
          await expect(Promise.resolve().then(verify)).rejects.toThrow(
            'JPEG_GAIN_MAP_VERIFICATION_FAILED',
          )
        }
      },
    )

    it('follows a little-endian IFD and table at their declared offsets on every delivery path', async () => {
      const variants = verifiers((view) => {
        // Move the MP entries ahead of the directory and change byte order.
        const bytes = new Uint8Array(
          view.buffer,
          view.byteOffset,
          view.byteLength,
        )
        const original = new DataView(bytes.slice().buffer)
        const ifd = 8 + 2 * 16
        view.setUint16(0, 0x4949)
        view.setUint16(2, 42, true)
        view.setUint32(4, ifd, true)
        for (let i = 0; i < 2 * 16; i += 4) {
          view.setUint32(8 + i, original.getUint32(first + i), true)
        }
        view.setUint16(ifd, 3, true)
        for (const [index, entry] of [
          version,
          imageCount,
          entryTag,
        ].entries()) {
          const at = ifd + 2 + index * 12
          view.setUint16(at, original.getUint16(entry), true)
          view.setUint16(at + 2, original.getUint16(entry + 2), true)
          view.setUint32(at + 4, original.getUint32(entry + 4), true)
          if (entry === version)
            view.setUint32(at + 8, original.getUint32(entry + 8))
          else view.setUint32(at + 8, entry === entryTag ? 8 : 2, true)
        }
        view.setUint32(ifd + 2 + 3 * 12, 0, true)
      })
      for (const verify of variants) {
        await expect(Promise.resolve().then(verify)).resolves.toBeUndefined()
      }
    })
  })

  it('throws when a stored gain-map export has no place for its segments', () => {
    expect(() =>
      planJpegMetadataInjection({
        header: Uint8Array.of(0, 1, 2),
        fullSize: 3,
        metadata: null,
        width: 1,
        height: 1,
        gainMap: { primaryByteLength: 2 },
      }),
    ).toThrow('JPEG_GAIN_MAP_LAYOUT_INVALID')
    expect(() =>
      planJpegMetadataInjection({
        header: stored,
        fullSize: primary.length,
        metadata: null,
        width: 1,
        height: 1,
        gainMap: layout,
      }),
    ).toThrow('JPEG_GAIN_MAP_LAYOUT_INVALID')
  })
})
