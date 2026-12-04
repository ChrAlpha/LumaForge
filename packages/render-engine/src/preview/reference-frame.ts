import type { RawRenderExposure } from '@lumaforge/luma-color-runtime'
import { RAW_RENDER_EXPOSURE_SOURCES } from '@lumaforge/luma-color-runtime'

import { platformSha256Hex, sha256Hex } from '../manifest/streaming-sha256'

// A reference frame is one decoded RGB frame stored losslessly with what it
// came from: the Uint16 samples the preview executors read, the RAW render
// exposure they draw it with, and the RAW fixture it was decoded from.
//
// File layout: the magic line, a little-endian u32 header length, the UTF-8
// JSON header, then the gzip payload. The payload predicts each sample from
// the same channel's left neighbour (a row's first sample from the one above
// it, the frame's first from 0), keeps the difference modulo 2^16, and writes
// all high bytes, then all low bytes.

export const REFERENCE_FRAME_SCHEMA = 'lumaforge.reference-frame.v1'

const MAGIC = new TextEncoder().encode('LUMAFORGE REFERENCE FRAME\n')
const CHANNELS = 3

/** The RAW file a reference frame was decoded from. */
export interface ReferenceFrameSource {
  fixture: string
  filename: string
  sha256: string
  license: string
  url: string
  device: string
}

export interface ReferenceFrameHeader {
  schema: typeof REFERENCE_FRAME_SCHEMA
  width: number
  height: number
  raw_render_exposure: RawRenderExposure
  source: ReferenceFrameSource
  decode: { stage: 'quick'; max_output_pixels: number }
  /** SHA-256 of the samples as little-endian Uint16 bytes. */
  frame_sha256: string
}

export interface ReferenceFrame {
  header: ReferenceFrameHeader
  /** Interleaved RGB samples, `width * height * 3` of them. */
  data: Uint16Array
}

export type ReferenceFrameRefusal =
  | 'bad-magic'
  | 'bad-header'
  | 'unsupported-schema'
  | 'bad-payload'
  | 'frame-mismatch'

export type DecodeReferenceFrameResult =
  | { kind: 'frame'; frame: ReferenceFrame }
  | { kind: 'refused'; reason: ReferenceFrameRefusal; message: string }

export type EncodeReferenceFrameInput = Omit<
  ReferenceFrameHeader,
  'schema' | 'frame_sha256'
> & { data: Uint16Array }

function sampleBytes(data: Uint16Array) {
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

/** SHA-256 of the samples as little-endian Uint16 bytes (every target platform is little-endian). */
export function referenceFrameSha256(data: Uint16Array): string {
  return sha256Hex(sampleBytes(data))
}

export async function encodeReferenceFrame(
  input: EncodeReferenceFrameInput,
): Promise<Uint8Array> {
  const { data, ...fields } = input
  if (data.length !== fields.width * fields.height * CHANNELS) {
    throw new RangeError(
      `Expected ${fields.width * fields.height * CHANNELS} samples, got ${data.length}.`,
    )
  }
  const header: ReferenceFrameHeader = {
    schema: REFERENCE_FRAME_SCHEMA,
    ...fields,
    frame_sha256: await platformSha256Hex(sampleBytes(data)),
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const payload = await transform(
    toPlanes(data, fields.width),
    new CompressionStream('gzip'),
  )
  const out = new Uint8Array(
    MAGIC.length + 4 + headerBytes.length + payload.length,
  )
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(MAGIC.length, headerBytes.length, true)
  out.set(headerBytes, MAGIC.length + 4)
  out.set(payload, MAGIC.length + 4 + headerBytes.length)
  return out
}

export async function decodeReferenceFrame(
  bytes: Uint8Array,
): Promise<DecodeReferenceFrameResult> {
  const refuse = (reason: ReferenceFrameRefusal, message: string) =>
    ({ kind: 'refused', reason, message }) as const
  if (
    bytes.length < MAGIC.length + 4 ||
    MAGIC.some((byte, index) => bytes[index] !== byte)
  ) {
    return refuse('bad-magic', 'Not a LumaForge reference frame.')
  }
  const headerLength = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(MAGIC.length, true)
  const payloadStart = MAGIC.length + 4 + headerLength
  if (payloadStart > bytes.length) {
    return refuse('bad-header', 'The header runs past the end of the file.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(MAGIC.length + 4, payloadStart),
      ),
    )
  } catch {
    return refuse('bad-header', 'The header is not JSON.')
  }
  if (isObject(parsed) && parsed.schema !== REFERENCE_FRAME_SCHEMA) {
    return refuse(
      'unsupported-schema',
      `Unsupported reference frame schema ${JSON.stringify(parsed.schema)}.`,
    )
  }
  const header = readHeader(parsed)
  if (!header) return refuse('bad-header', 'The header is malformed.')

  const sampleCount = header.width * header.height * CHANNELS
  let planes: Uint8Array
  try {
    planes = await transform(
      bytes.subarray(payloadStart),
      new DecompressionStream('gzip'),
    )
  } catch {
    return refuse('bad-payload', 'The payload does not decompress.')
  }
  if (planes.length !== sampleCount * 2) {
    return refuse(
      'bad-payload',
      `Expected ${sampleCount} samples, got ${planes.length / 2}.`,
    )
  }
  const data = fromPlanes(planes, header.width)
  if ((await platformSha256Hex(sampleBytes(data))) !== header.frame_sha256) {
    return refuse('frame-mismatch', 'The samples do not match frame_sha256.')
  }
  return { kind: 'frame', frame: { header, data } }
}

function predictor(
  data: Uint16Array,
  index: number,
  rowStart: number,
  rowStride: number,
) {
  if (index - rowStart >= CHANNELS) return data[index - CHANNELS]
  return rowStart > 0 ? data[index - rowStride] : 0
}

function toPlanes(data: Uint16Array, width: number): Uint8Array {
  const rowStride = width * CHANNELS
  const count = data.length
  const planes = new Uint8Array(count * 2)
  for (let rowStart = 0; rowStart < count; rowStart += rowStride) {
    for (let index = rowStart; index < rowStart + rowStride; index++) {
      const delta =
        (data[index] - predictor(data, index, rowStart, rowStride)) & 0xFFFF
      planes[index] = delta >> 8
      planes[count + index] = delta & 0xFF
    }
  }
  return planes
}

function fromPlanes(planes: Uint8Array, width: number): Uint16Array {
  const rowStride = width * CHANNELS
  const count = planes.length / 2
  const data = new Uint16Array(count)
  for (let rowStart = 0; rowStart < count; rowStart += rowStride) {
    for (let index = rowStart; index < rowStart + rowStride; index++) {
      const delta = (planes[index] << 8) | planes[count + index]
      data[index] =
        (predictor(data, index, rowStart, rowStride) + delta) & 0xFFFF
    }
  }
  return data
}

async function transform(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter()
  void writer
    .write(bytes as Uint8Array<ArrayBuffer>)
    .then(() => writer.close())
    .catch(() => undefined)
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = stream.readable.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    length += value.length
  }
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDimension(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readSource(value: unknown): ReferenceFrameSource | null {
  if (!isObject(value)) return null
  const { fixture, filename, sha256, license, url, device } = value
  const fields = [fixture, filename, sha256, license, url, device]
  if (!fields.every((field) => typeof field === 'string')) return null
  return {
    fixture: fixture as string,
    filename: filename as string,
    sha256: sha256 as string,
    license: license as string,
    url: url as string,
    device: device as string,
  }
}

function readHeader(value: unknown): ReferenceFrameHeader | null {
  if (!isObject(value)) return null
  const { width, height, raw_render_exposure, source, decode, frame_sha256 } =
    value
  if (!isDimension(width) || !isDimension(height)) return null
  if (
    !isObject(raw_render_exposure) ||
    !isFiniteNumber(raw_render_exposure.ev) ||
    !isFiniteNumber(raw_render_exposure.multiplier) ||
    !(RAW_RENDER_EXPOSURE_SOURCES as readonly unknown[]).includes(
      raw_render_exposure.source,
    )
  ) {
    return null
  }
  const frameSource = readSource(source)
  if (!frameSource) return null
  if (
    !isObject(decode) ||
    decode.stage !== 'quick' ||
    !isDimension(decode.max_output_pixels)
  ) {
    return null
  }
  if (typeof frame_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(frame_sha256))
    return null
  return {
    schema: REFERENCE_FRAME_SCHEMA,
    width,
    height,
    raw_render_exposure: {
      ev: raw_render_exposure.ev,
      multiplier: raw_render_exposure.multiplier,
      source: raw_render_exposure.source as RawRenderExposure['source'],
    },
    source: frameSource,
    decode: { stage: 'quick', max_output_pixels: decode.max_output_pixels },
    frame_sha256,
  }
}
