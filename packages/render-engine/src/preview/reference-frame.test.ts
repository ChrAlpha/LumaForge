import { describe, expect, it } from 'vitest'

import { sha256Hex } from '../manifest/streaming-sha256'
import type { EncodeReferenceFrameInput } from './reference-frame'
import {
  decodeReferenceFrame,
  encodeReferenceFrame,
  REFERENCE_FRAME_SCHEMA,
  referenceFrameSha256,
} from './reference-frame'

const MAGIC_LENGTH = 'LUMAFORGE REFERENCE FRAME\n'.length

function frameInput(width = 5, height = 4): EncodeReferenceFrameInput {
  const data = new Uint16Array(width * height * 3)
  // Values that wrap when predicted: large steps both ways, and both ends.
  for (let index = 0; index < data.length; index++) {
    data[index] = (index * 40_503 + (index % 7) * 9_001) & 0xFFFF
  }
  data[0] = 0xFFFF
  data[3] = 0
  return {
    width,
    height,
    data,
    raw_render_exposure: {
      ev: 0.55,
      multiplier: 1.4641,
      source: 'dng-baseline',
    },
    source: {
      fixture: 'raw-pixls-example-dng',
      filename: 'example.dng',
      sha256: 'a'.repeat(64),
      license: 'CC0',
      url: 'https://raw.pixls.us/example.dng',
      device: 'Example Camera',
    },
    decode: { stage: 'quick', max_output_pixels: 600_000 },
  }
}

function headerOf(bytes: Uint8Array) {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
    MAGIC_LENGTH,
    true,
  )
  const start = MAGIC_LENGTH + 4
  return {
    header: JSON.parse(
      new TextDecoder().decode(bytes.subarray(start, start + length)),
    ) as Record<string, unknown>,
    payload: bytes.subarray(start + length),
  }
}

function assemble(header: unknown, payload: Uint8Array) {
  const magic = new TextEncoder().encode('LUMAFORGE REFERENCE FRAME\n')
  const json = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(MAGIC_LENGTH + 4 + json.length + payload.length)
  out.set(magic)
  new DataView(out.buffer).setUint32(MAGIC_LENGTH, json.length, true)
  out.set(json, MAGIC_LENGTH + 4)
  out.set(payload, MAGIC_LENGTH + 4 + json.length)
  return out
}

/** The same file with its header replaced. */
function withHeader(bytes: Uint8Array, header: unknown) {
  return assemble(header, headerOf(bytes).payload)
}

async function gunzip(bytes: Uint8Array) {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gzip(bytes: Uint8Array) {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

describe('reference frames', () => {
  it('decode to the samples and header they were encoded from', async () => {
    const input = frameInput()
    const decoded = await decodeReferenceFrame(
      await encodeReferenceFrame(input),
    )

    expect(decoded.kind).toBe('frame')
    if (decoded.kind !== 'frame') return
    expect(decoded.frame.data).toEqual(input.data)
    const { data: _data, ...fields } = input
    expect(decoded.frame.header).toEqual({
      schema: REFERENCE_FRAME_SCHEMA,
      ...fields,
      frame_sha256: referenceFrameSha256(input.data),
    })
  })

  it('hash the samples as little-endian Uint16 bytes', () => {
    const data = new Uint16Array([0x0102, 0xA0B0])
    expect(referenceFrameSha256(data)).toBe(
      sha256Hex(new Uint8Array([0x02, 0x01, 0xB0, 0xA0])),
    )
  })

  it('predict each sample from its left neighbour, a row start from the row above', async () => {
    const width = 2
    const data = new Uint16Array([
      // row 0: pixel 0, pixel 1
      10, 20, 30, 15, 5, 0xFFFF,
      // row 1
      12, 18, 0, 13, 19, 1,
    ])
    const bytes = await encodeReferenceFrame({
      ...frameInput(width, 2),
      data,
    })
    const planes = await gunzip(headerOf(bytes).payload)
    const deltas = Array.from(
      { length: data.length },
      (_, index) => (planes[index] << 8) | planes[data.length + index],
    )
    expect(deltas).toEqual([
      10,
      20,
      30,
      5,
      (5 - 20) & 0xFFFF,
      0xFFFF - 30,
      2,
      (18 - 20) & 0xFFFF,
      (0 - 30) & 0xFFFF,
      1,
      1,
      1,
    ])
  })

  it('refuse a file that is not a reference frame', async () => {
    const bytes = await encodeReferenceFrame(frameInput())
    const other = bytes.slice()
    other[0] ^= 0xFF
    expect(await decodeReferenceFrame(other)).toMatchObject({
      kind: 'refused',
      reason: 'bad-magic',
    })
    expect(await decodeReferenceFrame(bytes.subarray(0, 4))).toMatchObject({
      reason: 'bad-magic',
    })
  })

  it('refuse a header that runs past the file, is not JSON, or misses a field', async () => {
    const bytes = await encodeReferenceFrame(frameInput())
    const long = bytes.slice()
    new DataView(long.buffer).setUint32(MAGIC_LENGTH, bytes.length, true)
    expect(await decodeReferenceFrame(long)).toMatchObject({
      reason: 'bad-header',
    })

    const garbled = bytes.slice()
    garbled[MAGIC_LENGTH + 4] = 0x7B + 1
    expect(await decodeReferenceFrame(garbled)).toMatchObject({
      reason: 'bad-header',
    })

    const { header } = headerOf(bytes)
    for (const broken of [
      { ...header, width: 0 },
      {
        ...header,
        raw_render_exposure: { ev: 0, multiplier: 1, source: 'guess' },
      },
      { ...header, source: { ...(header.source as object), device: 3 } },
      {
        ...header,
        decode: { stage: 'bounded-hq', max_output_pixels: 600_000 },
      },
      { ...header, frame_sha256: 'not-a-digest' },
    ]) {
      expect(
        await decodeReferenceFrame(withHeader(bytes, broken)),
      ).toMatchObject({ reason: 'bad-header' })
    }
  })

  it('refuse another schema by name', async () => {
    const bytes = await encodeReferenceFrame(frameInput())
    const { header } = headerOf(bytes)
    expect(
      await decodeReferenceFrame(
        withHeader(bytes, {
          ...header,
          schema: 'lumaforge.reference-frame.v2',
        }),
      ),
    ).toMatchObject({ reason: 'unsupported-schema' })
  })

  it('refuse a payload that does not decompress or holds another sample count', async () => {
    const bytes = await encodeReferenceFrame(frameInput())
    const { header, payload } = headerOf(bytes)
    const corrupt = bytes.slice(0, bytes.length - payload.length + 4)
    expect(await decodeReferenceFrame(corrupt)).toMatchObject({
      reason: 'bad-payload',
    })

    const short = withHeader(bytes, { ...header, height: 3 })
    expect(await decodeReferenceFrame(short)).toMatchObject({
      reason: 'bad-payload',
    })
  })

  it('refuse samples that do not match frame_sha256', async () => {
    const input = frameInput()
    const bytes = await encodeReferenceFrame(input)
    const { header, payload } = headerOf(bytes)
    const planes = await gunzip(payload)
    planes[planes.length - 1] ^= 1
    const rebuilt = assemble(header, await gzip(planes))
    expect(await decodeReferenceFrame(rebuilt)).toMatchObject({
      reason: 'frame-mismatch',
    })
  })

  it('refuse to encode a sample count that does not fit the dimensions', async () => {
    await expect(
      encodeReferenceFrame({ ...frameInput(), data: new Uint16Array(5) }),
    ).rejects.toThrow(RangeError)
  })
})
