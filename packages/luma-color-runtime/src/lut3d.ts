export function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

export function mix(a: number, b: number, t: number) {
  return a + (b - a) * t
}

/**
 * `Math.round` for a value in [0, 2^52) or NaN, without its branch: adding
 * the double just below one half rounds into the next integer exactly when
 * the value's fraction is at least one half.
 */
export function roundNonNegative(value: number) {
  return Math.floor(value + 0.49999999999999994)
}

export function sampleLutTrilinear(
  data: Float32Array,
  size: number,
  r: number,
  g: number,
  b: number,
  output: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const maxIndex = Math.max(0, size - 1)
  const x = clamp01(r) * maxIndex
  const y = clamp01(g) * maxIndex
  const z = clamp01(b) * maxIndex
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const z0 = Math.floor(z)
  const tx = x - x0
  const ty = y - y0
  const tz = z - z0
  // Offsets from the cell's first corner to its far side on each axis; zero
  // on an axis pinned at the last node.
  const dx = (Math.min(maxIndex, x0 + 1) - x0) * 3
  const dy = (Math.min(maxIndex, y0 + 1) - y0) * 3 * size
  const dz = (Math.min(maxIndex, z0 + 1) - z0) * 3 * size * size
  const corner = ((z0 * size + y0) * size + x0) * 3
  for (let channel = 0; channel < 3; channel += 1) {
    output[channel] = blendCell(data, corner + channel, dx, dy, dz, tx, ty, tz)
  }
  return output
}

/** One channel of a cell from its first corner `i`: along x, then y, then z. */
function blendCell(
  data: Float32Array,
  i: number,
  dx: number,
  dy: number,
  dz: number,
  tx: number,
  ty: number,
  tz: number,
) {
  const near = mix(
    mix(data[i], data[i + dx], tx),
    mix(data[i + dy], data[i + dy + dx], tx),
    ty,
  )
  const far = mix(
    mix(data[i + dz], data[i + dz + dx], tx),
    mix(data[i + dz + dy], data[i + dz + dy + dx], tx),
    ty,
  )
  return mix(near, far, tz)
}

/**
 * Interpolate the four vertices on the cell diagonal selected by descending
 * RGB fractions; equal fractions keep R before G before B.
 */
export function sampleLutTetrahedral(
  data: Float32Array,
  size: number,
  r: number,
  g: number,
  b: number,
  output: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const last = size - 1
  const strideG = 3 * size
  const strideB = strideG * size
  const positionR = clamp01(r) * last
  const positionG = clamp01(g) * last
  const positionB = clamp01(b) * last
  const cellR = Math.min(Math.floor(positionR), last - 1)
  const cellG = Math.min(Math.floor(positionG), last - 1)
  const cellB = Math.min(Math.floor(positionB), last - 1)
  const fr = positionR - cellR
  const fg = positionG - cellG
  const fb = positionB - cellB

  // Sort the axes by descending fraction, swapping only on a strict
  // inequality so that ties keep R, G, B order; the first axis steps first.
  let f1 = fr
  let f2 = fg
  let f3 = fb
  let step1 = 3
  let step2 = strideG
  let step3 = strideB
  let swap: number
  if (f2 > f1) {
    swap = f1
    f1 = f2
    f2 = swap
    swap = step1
    step1 = step2
    step2 = swap
  }
  if (f3 > f2) {
    swap = f2
    f2 = f3
    f3 = swap
    swap = step2
    step2 = step3
    step3 = swap
  }
  if (f2 > f1) {
    swap = f1
    f1 = f2
    f2 = swap
    swap = step1
    step1 = step2
    step2 = swap
  }

  const v0 = cellR * 3 + cellG * strideG + cellB * strideB
  for (let channel = 0; channel < 3; channel += 1) {
    output[channel] = blendTetrahedron(
      data,
      v0 + channel,
      step1,
      step2,
      step3,
      f1,
      f2,
      f3,
    )
  }
  return output
}

/**
 * One channel of the tetrahedron from vertex `v0` along the axes' steps in
 * order, by their fractions f1 ≥ f2 ≥ f3.
 */
function blendTetrahedron(
  data: Float32Array,
  v0: number,
  step1: number,
  step2: number,
  step3: number,
  f1: number,
  f2: number,
  f3: number,
) {
  const v1 = v0 + step1
  const v2 = v1 + step2
  return (
    (1 - f1) * data[v0] +
    (f1 - f2) * data[v1] +
    (f2 - f3) * data[v2] +
    f3 * data[v2 + step3]
  )
}
