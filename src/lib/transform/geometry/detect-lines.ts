import { fitFamily } from '~/lib/transform/geometry/fit-family'
import type { AnalysisImage, LineSegment } from '~/lib/transform/geometry/types'

interface Edge {
  x: number
  y: number
  angle: number
  strength: number
}

interface Peak {
  angle: number
  rho: number
  votes: number
}

/**
 * The working-size luminance and its Sobel magnitude. The weak thresholds read
 * the same lifted luminance, so they share one field.
 */
interface GradientField {
  width: number
  height: number
  gray: Float32Array
  magnitudes: Float32Array
  maximum: number
}

function luminance(
  image: AnalysisImage,
  width: number,
  height: number,
  liftShadows: boolean,
): Float32Array {
  const data = image.data
  const columns = new Int32Array(width)
  for (let x = 0; x < width; x++) {
    columns[x] =
      Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / width)) *
      4
  }
  const result = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const row =
      Math.min(
        image.height - 1,
        Math.floor(((y + 0.5) * image.height) / height),
      ) *
      image.width *
      4
    for (let x = 0; x < width; x++) {
      const offset = row + columns[x]
      // Stored as the float32 the lift then reads back.
      const value = Math.fround(
        ((data[offset] * 0.2126 +
          data[offset + 1] * 0.7152 +
          data[offset + 2] * 0.0722) *
          data[offset + 3]) /
          255,
      )
      result[y * width + x] = liftShadows ? Math.sqrt(value / 255) * 255 : value
    }
  }
  const blurred = new Float32Array(result.length)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x
      blurred[p] =
        (result[p] * 4 +
          (result[p - 1] +
            result[p + 1] +
            result[p - width] +
            result[p + width]) *
            2 +
          result[p - width - 1] +
          result[p - width + 1] +
          result[p + width - 1] +
          result[p + width + 1]) /
        16
    }
  }
  return blurred
}

function sobelX(gray: Float32Array, p: number, width: number): number {
  return (
    gray[p - width + 1] +
    2 * gray[p + 1] +
    gray[p + width + 1] -
    gray[p - width - 1] -
    2 * gray[p - 1] -
    gray[p + width - 1]
  )
}

function sobelY(gray: Float32Array, p: number, width: number): number {
  return (
    gray[p + width - 1] +
    2 * gray[p + width] +
    gray[p + width + 1] -
    gray[p - width - 1] -
    2 * gray[p - width] -
    gray[p - width + 1]
  )
}

function gradientField(
  image: AnalysisImage,
  liftShadows: boolean,
): GradientField {
  const scale = Math.min(1, 640 / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const gray = luminance(image, width, height, liftShadows)
  const magnitudes = new Float32Array(gray.length)
  let maximum = 0
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const p = y * width + x
      const magnitude = Math.hypot(
        sobelX(gray, p, width),
        sobelY(gray, p, width),
      )
      magnitudes[p] = magnitude
      maximum = Math.max(maximum, magnitude)
    }
  }
  return { width, height, gray, magnitudes, maximum }
}

/** The gradient's direction in [0, π), kept at float32 like its magnitude. */
function gradientDirection(gx: number, gy: number): number {
  return Math.fround((Math.atan2(gy, gx) + Math.PI) % Math.PI)
}

/**
 * Whether the gradient's direction lies closer to the x axis than to the y
 * axis. Away from the diagonal its components say so without atan2: the 1e-5
 * relative margin keeps the direction over 5e-6 radians from the diagonal,
 * far beyond its float32 rounding.
 */
function acrossColumns(gx: number, gy: number): boolean {
  const ax = Math.abs(gx)
  const ay = Math.abs(gy)
  if (ax > ay * 1.00001) return true
  if (ay > ax * 1.00001) return false
  const angle = gradientDirection(gx, gy)
  return Math.abs(Math.cos(angle)) > Math.abs(Math.sin(angle))
}

function findEdges(field: GradientField, weak: boolean, wide: boolean): Edge[] {
  const { width, height, gray, magnitudes, maximum } = field
  const threshold = weak
    ? wide
      ? Math.max(12, maximum * 0.035)
      : Math.max(20, maximum * 0.05)
    : Math.max(45, maximum * 0.13)
  const edges: Edge[] = []
  for (let y = 3; y < height - 3; y++) {
    for (let x = 3; x < width - 3; x++) {
      const p = y * width + x
      if (magnitudes[p] < threshold) continue
      const gx = sobelX(gray, p, width)
      const gy = sobelY(gray, p, width)
      const offset = acrossColumns(gx, gy) ? 1 : width
      if (
        magnitudes[p] < magnitudes[p - offset] ||
        magnitudes[p] <= magnitudes[p + offset]
      )
        continue
      edges.push({
        x,
        y,
        angle: gradientDirection(gx, gy),
        strength: Math.max(weak ? 0.5 : 0, Math.min(2, magnitudes[p] / 128)),
      })
    }
  }
  return edges.length > width * height * 0.2 ? [] : edges
}

function findPeaks(
  edges: Edge[],
  width: number,
  height: number,
  weak: boolean,
  wide: boolean,
): Peak[] {
  const diagonal = Math.ceil(Math.hypot(width, height))
  const stride = diagonal * 2 + 1
  const accumulator = new Float32Array(180 * stride)
  const cosines = Array.from({ length: 180 }, (_, index) =>
    Math.cos((index * Math.PI) / 180),
  )
  const sines = Array.from({ length: 180 }, (_, index) =>
    Math.sin((index * Math.PI) / 180),
  )
  for (const edge of edges) {
    const normal = Math.round((edge.angle * 180) / Math.PI)
    const angleRadius = wide ? 10 : 3
    for (let offset = -angleRadius; offset <= angleRadius; offset++) {
      const angle = (normal + offset + 180) % 180
      const rho =
        Math.round(edge.x * cosines[angle] + edge.y * sines[angle]) + diagonal
      accumulator[angle * stride + rho] += edge.strength
    }
  }
  const candidates: Peak[] = []
  const minimum = weak
    ? Math.max(20, Math.min(width, height) * 0.065)
    : Math.max(24, Math.min(width, height) * 0.11)
  for (let angle = 0; angle < 180; angle++) {
    for (let rho = 1; rho < stride - 1; rho++) {
      const index = angle * stride + rho
      const votes = accumulator[index]
      if (
        votes < minimum ||
        votes < accumulator[index - 1] ||
        votes <= accumulator[index + 1]
      )
        continue
      candidates.push({ angle, rho: rho - diagonal, votes })
    }
  }
  candidates.sort((left, right) => right.votes - left.votes)
  const peaks: Peak[] = []
  for (const candidate of candidates) {
    if (
      peaks.some((peak) => {
        const angleDifference = Math.abs(peak.angle - candidate.angle)
        return (
          (angleDifference <= 3 && Math.abs(peak.rho - candidate.rho) < 5) ||
          (angleDifference >= 177 && Math.abs(peak.rho + candidate.rho) < 5)
        )
      })
    )
      continue
    peaks.push(candidate)
    if (peaks.length >= (weak ? 180 : 100)) break
  }
  return peaks
}

function fitSegment(points: Edge[], minimumLength: number): LineSegment | null {
  if (points.length < minimumLength * 0.45) return null
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length
  let xx = 0
  let xy = 0
  let yy = 0
  for (const point of points) {
    xx += (point.x - cx) ** 2
    xy += (point.x - cx) * (point.y - cy)
    yy += (point.y - cy) ** 2
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy)
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  const projections = points.map(
    (point) => (point.x - cx) * dx + (point.y - cy) * dy,
  )
  const first = Math.min(...projections)
  const last = Math.max(...projections)
  const length = last - first
  if (length < minimumLength || points.length / length < 0.45) return null
  const error =
    points.reduce(
      (sum, point) => sum + (-(point.x - cx) * dy + (point.y - cy) * dx) ** 2,
      0,
    ) / points.length
  if (error > 2.5) return null
  const kind =
    Math.abs(dx) < 0.57
      ? 'vertical'
      : Math.abs(dy) < 0.57
        ? 'horizontal'
        : 'other'
  return {
    start: { x: cx + first * dx, y: cy + first * dy },
    end: { x: cx + last * dx, y: cy + last * dy },
    length,
    kind,
    strength: Math.min(1, points.length / length) / (1 + error),
  }
}

function duplicate(first: LineSegment, second: LineSegment): boolean {
  const dx = (first.end.x - first.start.x) / first.length
  const dy = (first.end.y - first.start.y) / first.length
  const sx = (second.end.x - second.start.x) / second.length
  const sy = (second.end.y - second.start.y) / second.length
  if (Math.abs(dx * sy - dy * sx) > 0.035) return false
  const distance = (point: { x: number; y: number }) =>
    Math.abs((point.x - first.start.x) * dy - (point.y - first.start.y) * dx)
  if (distance(second.start) > 6 || distance(second.end) > 6) return false
  const start =
    (second.start.x - first.start.x) * dx +
    (second.start.y - first.start.y) * dy
  const end =
    (second.end.x - first.start.x) * dx + (second.end.y - first.start.y) * dy
  return Math.min(start, end) < first.length + 8 && Math.max(start, end) > -8
}

/** Each pixel's edge, as its index in `edges` plus one; zero where there is none. */
function edgeGrid(edges: Edge[], width: number, height: number): Int32Array {
  const grid = new Int32Array(width * height)
  for (let index = 0; index < edges.length; index++)
    grid[edges[index].y * width + edges[index].x] = index + 1
  return grid
}

const LINE_REACH = 2.2

/**
 * The edges within reach of the line x·cos + y·sin = rho whose direction runs
 * along it, ordered along the line (by -x·sin + y·cos, ties in raster order).
 * The band crosses each row, or each column when the line runs closer to
 * horizontal, in a span a few pixels long; only the pixels in that span,
 * widened by one on each side, are tested.
 */
function edgesAlongLine(
  edges: Edge[],
  grid: Int32Array,
  width: number,
  height: number,
  angle: number,
  rho: number,
): Edge[] {
  const cosine = Math.cos(angle)
  const sine = Math.sin(angle)
  const found: number[] = []
  const visit = (x: number, y: number) => {
    const entry = grid[y * width + x]
    if (entry === 0) return
    const edge = edges[entry - 1]
    if (
      Math.abs(edge.x * cosine + edge.y * sine - rho) < LINE_REACH &&
      Math.abs(Math.cos(edge.angle - angle)) > 0.97
    )
      found.push(entry - 1)
  }
  if (Math.abs(cosine) >= Math.abs(sine)) {
    const reach = LINE_REACH / Math.abs(cosine) + 1
    for (let y = 0; y < height; y++) {
      const center = (rho - y * sine) / cosine
      const last = Math.min(width - 1, Math.floor(center + reach))
      for (let x = Math.max(0, Math.ceil(center - reach)); x <= last; x++)
        visit(x, y)
    }
  } else {
    const reach = LINE_REACH / Math.abs(sine) + 1
    for (let x = 0; x < width; x++) {
      const center = (rho - x * cosine) / sine
      const last = Math.min(height - 1, Math.floor(center + reach))
      for (let y = Math.max(0, Math.ceil(center - reach)); y <= last; y++)
        visit(x, y)
    }
  }
  const keys = new Float64Array(found.length)
  for (let k = 0; k < found.length; k++) {
    const edge = edges[found[k]]
    keys[k] = -edge.x * sine + edge.y * cosine
  }
  return Array.from(found.keys())
    .sort(
      (left, right) => keys[left] - keys[right] || found[left] - found[right],
    )
    .map((k) => edges[found[k]])
}

function detectAtThreshold(
  image: AnalysisImage,
  field: GradientField,
  weak: boolean,
  wide = false,
): LineSegment[] {
  const { width, height } = field
  const edges = findEdges(field, weak, wide)
  const peaks = findPeaks(edges, width, height, weak, wide)
  const grid = edgeGrid(edges, width, height)
  const segments: LineSegment[] = []
  const minimumLength = Math.max(30, Math.min(width, height) * 0.1)
  for (const peak of peaks) {
    const points = edgesAlongLine(
      edges,
      grid,
      width,
      height,
      (peak.angle * Math.PI) / 180,
      peak.rho,
    )
    let first = 0
    for (let index = 1; index <= points.length; index++) {
      if (
        index < points.length &&
        Math.hypot(
          points[index].x - points[index - 1].x,
          points[index].y - points[index - 1].y,
        ) < 10
      )
        continue
      const segment = fitSegment(points.slice(first, index), minimumLength)
      if (segment) segments.push(segment)
      first = index
    }
  }
  segments.sort(
    (left, right) =>
      right.length * right.strength - left.length * left.strength,
  )
  const unique: LineSegment[] = []
  for (const segment of segments) {
    if (!unique.some((existing) => duplicate(existing, segment)))
      unique.push(segment)
    if (unique.length >= (weak ? 128 : 64)) break
  }
  return unique.map((line) => {
    const start = {
      x: (line.start.x * image.width) / width,
      y: (line.start.y * image.height) / height,
    }
    const end = {
      x: (line.end.x * image.width) / width,
      y: (line.end.y * image.height) / height,
    }
    return {
      ...line,
      start,
      end,
      length: Math.hypot(end.x - start.x, end.y - start.y),
    }
  })
}

export function detectLines(image: AnalysisImage): LineSegment[] {
  const strong = detectAtThreshold(image, gradientField(image, false), false)
  const kinds = ['vertical', 'horizontal'] as const
  const confidence = (lines: LineSegment[], kind: (typeof kinds)[number]) =>
    fitFamily(lines, kind, image.width, image.height)?.confidence ?? 0
  if (kinds.every((kind) => confidence(strong, kind) >= 0.65)) return strong
  const lifted = gradientField(image, true)
  const shadows = detectAtThreshold(image, lifted, true)
  const candidates = [strong, shadows]
  if (kinds.every((kind) => confidence(shadows, kind) < 0.3))
    candidates.push(detectAtThreshold(image, lifted, true, true))
  const selected = strong.filter((line) => line.kind === 'other')
  for (const kind of kinds) {
    const best = candidates.reduce((previous, current) =>
      confidence(current, kind) > confidence(previous, kind)
        ? current
        : previous,
    )
    selected.push(...best.filter((line) => line.kind === kind))
  }
  return selected
}
