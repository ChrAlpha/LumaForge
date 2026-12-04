import { EXPORT_GEOMETRY_MATTE } from '@lumaforge/render-engine/export'
import type { Matrix3, Point } from '@lumaforge/render-engine/geometry'
import { applyMatrix, invertMatrix } from '@lumaforge/render-engine/geometry'

import {
  multiplyMatrices,
  rotationMatrix,
} from '~/lib/transform/geometry/matrix'
import type { PreviewFrame } from '~/lib/transform/preview-types'
import type {
  ManualTransform,
  RenderedPreview,
} from '~/lib/transform/transform-types'

const CORNERS: Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export function composeManualTransform(
  base: Matrix3,
  manual: ManualTransform,
  aspectRatio: number,
): Matrix3 {
  const center: Matrix3 = [1, 0, -0.5, 0, 1, -0.5, 0, 0, 1]
  const perspective: Matrix3 = [
    1,
    0,
    0,
    0,
    1,
    0,
    manual.horizontal / 100,
    manual.vertical / 100,
    1,
  ]
  const scale = manual.scale / 100
  const restore: Matrix3 = [
    scale * (1 + manual.aspect / 100),
    0,
    0.5 + manual.offsetX / 100,
    0,
    scale,
    0.5 + manual.offsetY / 100,
    0,
    0,
    1,
  ]
  const adjustment = multiplyMatrices(
    restore,
    multiplyMatrices(perspective, center),
  )
  return multiplyMatrices(
    adjustment,
    multiplyMatrices(rotationMatrix(manual.rotate, aspectRatio), base),
  )
}

function checkedInverse(matrix: Matrix3): Matrix3 {
  const inverse = invertMatrix(matrix)
  const denominators = CORNERS.map(
    ({ x, y }) => matrix[6] * x + matrix[7] * y + matrix[8],
  )
  if (
    !inverse ||
    matrix.some((value) => !Number.isFinite(value)) ||
    denominators.some(
      (value) =>
        Math.abs(value) < 1e-6 ||
        Math.sign(value) !== Math.sign(denominators[0]),
    )
  ) {
    throw new Error('invalid-transform')
  }
  return inverse
}

function cropScale(inverse: Matrix3): number {
  const inside = (scale: number) =>
    CORNERS.every((corner) => {
      const point = applyMatrix(inverse, {
        x: 0.5 + (corner.x - 0.5) * scale,
        y: 0.5 + (corner.y - 0.5) * scale,
      })
      return (
        point && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
      )
    })
  if (inside(1)) return 1
  if (!inside(0)) throw new Error('invalid-transform')
  let low = 0
  let high = 1
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2
    if (inside(middle)) low = middle
    else high = middle
  }
  if (low < 0.08) throw new Error('invalid-transform')
  return low
}

/**
 * Reject a mapping whose projective horizon falls inside the frame it renders.
 *
 * `checkedInverse` guards the forward denominator over the source square, but
 * sampling runs the inverse over the OUTPUT square, where the denominator can
 * still cross zero. Past that line the frame stops being a projection of the
 * photograph, and the full-resolution export refuses it — so the preview has to
 * refuse it too rather than show something that cannot be delivered.
 */
function assertNoFoldInOutput(inverse: Matrix3, scale: number): void {
  const start = (1 - scale) / 2
  const end = start + scale
  const denominators = [
    [start, start],
    [end, start],
    [end, end],
    [start, end],
  ].map(([x, y]) => inverse[6] * x! + inverse[7] * y! + inverse[8])

  if (
    denominators.some(
      (value) =>
        !Number.isFinite(value) ||
        Math.abs(value) < 1e-6 ||
        Math.sign(value) !== Math.sign(denominators[0]!),
    )
  ) {
    throw new Error('invalid-transform')
  }
}

export function renderTransformedPreview(
  source: PreviewFrame,
  matrix: Matrix3,
  constrainCrop: boolean,
): RenderedPreview {
  const inverse = checkedInverse(matrix)
  if (
    source.width < 1 ||
    source.height < 1 ||
    source.data.length !== source.width * source.height * 4
  ) {
    throw new Error('invalid-image')
  }
  const scale = constrainCrop ? cropScale(inverse) : 1
  assertNoFoldInOutput(inverse, scale)
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  const data = new Uint8ClampedArray(width * height * 4)
  const [a, b, c, d, e, f, g, h, i] = inverse
  const start = (1 - scale) / 2
  const outputToWorld: Matrix3 = [scale, 0, start, 0, scale, start, 0, 0, 1]
  const worldToOutput = invertMatrix(outputToWorld)!

  // Each source pixel is read as one little-endian RGBA word, as every target
  // platform stores it; a view that does not start on a word is copied once.
  const pixels =
    source.data.byteOffset % 4 === 0 ? source.data : source.data.slice()
  const words = new Uint32Array(
    pixels.buffer,
    pixels.byteOffset,
    pixels.length / 4,
  )
  const sourceWidth = source.width
  const sourceHeight = source.height
  const lastX = sourceWidth - 1
  const lastY = sourceHeight - 1
  const rightEdge = sourceWidth - 0.5
  const bottomEdge = sourceHeight - 0.5
  const [matteR, matteG, matteB] = EXPORT_GEOMETRY_MATTE
  // Output (px, py) samples the source at (a·px + b·py + c) / (g·px + h·py + i)
  // and (d·px + e·py + f) / (g·px + h·py + i). The products with px are taken
  // once per column and those with py once per row; every sum adds them in
  // that order. Without perspective that denominator is exactly one, and so
  // the division leaves both coordinates as they are.
  const affine = g === 0 && h === 0 && i === 1
  const columnA = new Float64Array(width)
  const columnD = new Float64Array(width)
  const columnG = new Float64Array(width)
  for (let x = 0; x < width; x++) {
    const px = start + ((x + 0.5) / width) * scale
    columnA[x] = a * px
    columnD[x] = d * px
    columnG[x] = g * px
  }

  let dest = 0
  for (let y = 0; y < height; y++) {
    const py = start + ((y + 0.5) / height) * scale
    const rowB = b * py
    const rowE = e * py
    const rowH = h * py
    for (let x = 0; x < width; x++, dest += 4) {
      let u = columnA[x] + rowB + c
      let v = columnD[x] + rowE + f
      if (!affine) {
        const denominator = columnG[x] + rowH + i
        u /= denominator
        v /= denominator
      }
      const sx = u * sourceWidth - 0.5
      const sy = v * sourceHeight - 0.5
      data[dest + 3] = 255
      // Written so that NaN and the infinities fall outside, too.
      if (!(sx >= -0.5 && sx <= rightEdge && sy >= -0.5 && sy <= bottomEdge)) {
        data[dest] = matteR
        data[dest + 1] = matteG
        data[dest + 2] = matteB
        continue
      }
      const boundedX = sx > 0 ? (sx < lastX ? sx : lastX) : 0
      const boundedY = sy > 0 ? (sy < lastY ? sy : lastY) : 0
      const x0 = boundedX | 0
      const y0 = boundedY | 0
      const x1 = x0 < lastX ? x0 + 1 : lastX
      const y1 = y0 < lastY ? y0 + 1 : lastY
      const fx = boundedX - x0
      const fy = boundedY - y0
      const top = y0 * sourceWidth
      const bottom = y1 * sourceWidth
      const p0 = words[top + x0]
      const p1 = words[top + x1]
      const p2 = words[bottom + x0]
      const p3 = words[bottom + x1]
      const w0 = (1 - fx) * (1 - fy)
      const w1 = fx * (1 - fy)
      const w2 = (1 - fx) * fy
      const w3 = fx * fy
      if ((p0 & p1 & p2 & p3) >>> 24 === 255) {
        // An opaque sample composites over the matte to itself.
        data[dest] =
          w0 * (p0 & 255) + w1 * (p1 & 255) + w2 * (p2 & 255) + w3 * (p3 & 255)
        data[dest + 1] =
          w0 * ((p0 >>> 8) & 255) +
          w1 * ((p1 >>> 8) & 255) +
          w2 * ((p2 >>> 8) & 255) +
          w3 * ((p3 >>> 8) & 255)
        data[dest + 2] =
          w0 * ((p0 >>> 16) & 255) +
          w1 * ((p1 >>> 16) & 255) +
          w2 * ((p2 >>> 16) & 255) +
          w3 * ((p3 >>> 16) & 255)
        continue
      }
      const t0 = (p0 >>> 24) / 255
      const t1 = (p1 >>> 24) / 255
      const t2 = (p2 >>> 24) / 255
      const t3 = (p3 >>> 24) / 255
      data[dest] =
        w0 * ((p0 & 255) * t0 + matteR * (1 - t0)) +
        w1 * ((p1 & 255) * t1 + matteR * (1 - t1)) +
        w2 * ((p2 & 255) * t2 + matteR * (1 - t2)) +
        w3 * ((p3 & 255) * t3 + matteR * (1 - t3))
      data[dest + 1] =
        w0 * (((p0 >>> 8) & 255) * t0 + matteG * (1 - t0)) +
        w1 * (((p1 >>> 8) & 255) * t1 + matteG * (1 - t1)) +
        w2 * (((p2 >>> 8) & 255) * t2 + matteG * (1 - t2)) +
        w3 * (((p3 >>> 8) & 255) * t3 + matteG * (1 - t3))
      data[dest + 2] =
        w0 * (((p0 >>> 16) & 255) * t0 + matteB * (1 - t0)) +
        w1 * (((p1 >>> 16) & 255) * t1 + matteB * (1 - t1)) +
        w2 * (((p2 >>> 16) & 255) * t2 + matteB * (1 - t2)) +
        w3 * (((p3 >>> 16) & 255) * t3 + matteB * (1 - t3))
    }
  }
  return {
    frame: { width, height, data },
    displayMatrix: multiplyMatrices(worldToOutput, matrix),
    retainedArea: scale * scale,
  }
}
