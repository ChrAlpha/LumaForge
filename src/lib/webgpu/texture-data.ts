import { GPUReadbackScope } from './async-resources'
import type { RawUploadInput } from './contract'

/** The GPU accepts only RGB16 linear ProPhoto; any other layout is refused. */
export function validateImageUpload(
  input: RawUploadInput,
  maxDimension: number,
) {
  const { width, height, data } = input
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > maxDimension ||
    height > maxDimension ||
    data.length !== width * height * 3
  )
    throw new Error('GPU_IMAGE_LAYOUT_INVALID')
}

/**
 * Bound transient upload memory; WebGPU has no three-channel U16 format. A
 * staged texel is two little-endian words, as every target platform stores
 * them: red and green, then blue and an opaque alpha.
 */
export function uploadRgb16(
  device: GPUDevice,
  texture: GPUTexture,
  input: RawUploadInput,
) {
  const rows = Math.min(
    input.height,
    Math.max(1, Math.floor((4 * 1024 * 1024) / (input.width * 8))),
  )
  const staging = new Uint16Array(input.width * rows * 4)
  const words = new Uint32Array(staging.buffer)
  const samples = input.data
  for (let y = 0; y < input.height; y += rows) {
    const count = Math.min(rows, input.height - y)
    const end = input.width * count * 2
    for (
      let source = y * input.width * 3, target = 0;
      target < end;
      source += 3, target += 2
    ) {
      words[target] = samples[source] | (samples[source + 1] << 16)
      words[target + 1] = samples[source + 2] | 0xFFFF0000
    }
    device.queue.writeTexture(
      { texture, origin: [0, y] },
      staging,
      { bytesPerRow: input.width * 8 },
      [input.width, count],
    )
  }
}

export function padLut(data: Float32Array): Float32Array<ArrayBuffer> {
  if (data.length % 3 !== 0) throw new Error('GPU_LUT_LAYOUT_INVALID')
  const padded = new Float32Array((data.length / 3) * 4)
  for (
    let source = 0, target = 0;
    source < data.length;
    source += 3, target += 4
  ) {
    padded[target] = data[source]
    padded[target + 1] = data[source + 1]
    padded[target + 2] = data[source + 2]
    padded[target + 3] = 1
  }
  return padded
}

export function decodeFloat16(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1
  const exponent = (bits >>> 10) & 31
  const fraction = bits & 1023
  if (exponent === 0) return sign * fraction * 2 ** -24
  if (exponent === 31)
    return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15)
}

let float16Table: Float32Array | null = null

/** Every half-precision value by its bits; each is exact in float32. */
function float16Values(): Float32Array {
  return (float16Table ??= Float32Array.from({ length: 1 << 16 }, (_, bits) =>
    decodeFloat16(bits),
  ))
}

/** Readback is explicit and asynchronous; never part of an interactive frame. */
export async function readFloat16Texture(
  device: GPUDevice,
  texture: GPUTexture,
  scope = new GPUReadbackScope(),
) {
  const { width, height } = texture
  const bytesPerRow = Math.ceil((width * 8) / 256) * 256
  scope.assertActive()
  const buffer = scope.track(
    device.createBuffer({
      label: 'raw-preview-readback',
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }),
    bytesPerRow * height,
  )
  try {
    const encoder = device.createCommandEncoder()
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [
      width,
      height,
    ])
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    scope.assertActive()
    const mapped = new Uint16Array(buffer.getMappedRange())
    const pixels = new Float32Array(width * height * 4)
    const decoded = float16Values()
    for (let y = 0, to = 0; y < height; y++) {
      const row = (y * bytesPerRow) / 2
      for (let x = 0; x < width * 4; x++, to++)
        pixels[to] = decoded[mapped[row + x]]
    }
    return pixels
  } finally {
    if (buffer.mapState === 'mapped') buffer.unmap()
    scope.release(buffer)
  }
}
