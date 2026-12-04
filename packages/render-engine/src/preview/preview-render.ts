import type {
  HdrPreviewView,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import {
  createHdrPreviewRowBandProcessor,
  createRowBandProcessor,
} from '@lumaforge/luma-color-runtime'

const PREVIEW_ROW_BAND_ROWS = 32

export type RenderCpuPreviewFrameInput = {
  data: Uint16Array
  width: number
  height: number
  graph: SupportedExportColorGraphDescriptor
  /**
   * Draw what the gain-map export's HDR rendition holds instead of the SDR
   * picture. Only a graph with an HDR rendition has one; any other throws
   * `HDR_GAIN_MAP_UNSUPPORTED_PIPELINE`.
   */
  hdrView?: HdrPreviewView
}

export function renderCpuPreviewFrame({
  data,
  width,
  height,
  graph,
  hdrView,
}: RenderCpuPreviewFrameInput): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4)
  const rowBand = {
    width,
    rowBandRows: Math.min(PREVIEW_ROW_BAND_ROWS, height),
    graph,
  }
  const proc = hdrView
    ? createHdrPreviewRowBandProcessor({ ...rowBand, view: hdrView })
    : createRowBandProcessor(rowBand)

  // One little-endian RGBA word per pixel (every target platform is
  // little-endian).
  const pixels = new Uint32Array(rgba.buffer)

  for (let row = 0; row < height; row += proc.rowBandRows) {
    const rowCount = Math.min(proc.rowBandRows, height - row)
    const srcOffset = row * width * 3
    const band = data.subarray(srcOffset, srcOffset + rowCount * width * 3)
    const rgb = proc.processUint16Rows(band, rowCount)
    const pixelCount = rowCount * width
    const dstPixelOffset = row * width
    for (let p = 0; p < pixelCount; p += 1) {
      const s = p * 3
      pixels[dstPixelOffset + p] =
        0xFF000000 | (rgb[s + 2] << 16) | (rgb[s + 1] << 8) | rgb[s]
    }
  }

  return rgba
}
