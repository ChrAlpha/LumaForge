import { createTableLook, parseCubeLUT } from '@lumaforge/luma-color-runtime'

import { displaySpaceRgb8 } from './display-space-vectors.mjs'

export const LIMITS = Object.freeze({
  // Presented canvas vs the processed texture it samples.
  maxByteError: 2,
  meanByteError: 0.25,
  // WebGPU preview vs the TS export executor, in 8-bit display code values.
  referenceMaxByteError: 2,
  referenceMeanByteError: 0.1,
})

/** Linear ProPhoto rgb-u16, the only frame layout the app decodes RAW into. */
export function makeImage(width = 97, height = 65) {
  const channels = 3
  const data = new Uint16Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * channels
      // Asymmetric axes and corner colors detect flips, transposes and channel swaps.
      const rgb = [
        0.02 + (0.91 * x) / (width - 1),
        0.03 + (0.79 * y) / (height - 1),
        0.01 + (0.63 * ((x * 7 + y * 3) % 31)) / 30,
      ]
      if (x < 8 && y < 8) rgb.splice(0, 3, 0.9, 0.1, 0.05)
      if (x >= width - 8 && y >= height - 8) rgb.splice(0, 3, 0.05, 0.15, 0.8)
      for (let channel = 0; channel < 3; channel++)
        data[offset + channel] = Math.round(rgb[channel] * 65535)
    }
  }
  return {
    data,
    width,
    height,
    layout: 'rgb-u16',
    colorSpace: 'linear-prophoto-rgb',
    renderExposureEv: 0.4,
    renderExposureMultiplier: 2 ** 0.4,
  }
}

export function makeLut(
  role = 'display-look',
  inputTransfer = 'srgb',
  legal = false,
  size = 17,
) {
  const data = new Float32Array(size ** 3 * 3)
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const offset = (b * size * size + g * size + r) * 3
        data[offset] = 0.08 + 0.84 * (r / (size - 1)) ** 0.9
        data[offset + 1] = 0.03 + (0.9 * g) / (size - 1)
        data[offset + 2] = 0.05 + 0.8 * (b / (size - 1)) ** 1.1
      }
  const selection = {
    role,
    inputGamut: role === 'display-look' ? 'srgb-rec709' : 'rec2020',
    inputTransfer,
    inputRange: legal ? 'legal' : 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: legal ? 'legal' : 'full',
  }
  return {
    size,
    data,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    selection,
  }
}

export function resolveFixtureLook(candidate) {
  if (!candidate) return { look: null, refusal: null }
  if (!candidate.selection) return { look: null, refusal: 'Unconfirmed input' }
  const result = createTableLook(candidate, candidate.selection)
  return result.ok
    ? { look: result.look, refusal: null }
    : { look: null, refusal: result.issues[0].message }
}

/** Non-neutral user color, so a preview that drops it with the look shows. */
export const ADJUSTED_USER_COLOR = Object.freeze({
  userExposureEv: 0.35,
  userContrast: 18,
  userHighlights: -22,
  userShadows: 16,
  userWhites: -8,
  userBlacks: 6,
  userTemperature: 21,
  userTint: -9,
  userSaturation: 14,
  userVibrance: 11,
  selectiveColor: {
    orange: { hue: 12, saturation: -18, lightness: 6 },
    blue: { hue: -9, saturation: 15, lightness: -4 },
  },
})

export function scenarios(transferIds = []) {
  const result = [{ name: 'neutral', params: {} }]
  result.push(
    {
      name: 'tone',
      params: {
        userExposureEv: 0.4,
        userContrast: 32,
        userHighlights: -35,
        userShadows: 22,
        userWhites: -17,
        userBlacks: 15,
      },
    },
    { name: 'color-balance', params: { userTemperature: 37, userTint: -24 } },
    {
      name: 'saturation-boost',
      params: { userSaturation: 55, userVibrance: 65 },
    },
    {
      name: 'saturation-cut',
      params: { userSaturation: -52, userVibrance: -42 },
    },
    {
      name: 'selective-color',
      params: {
        selectiveColor: Object.fromEntries(
          [
            'red',
            'orange',
            'yellow',
            'green',
            'aqua',
            'blue',
            'purple',
            'magenta',
          ].map((band, index) => [
            band,
            {
              hue: index % 2 ? 42 : -27,
              saturation: index % 3 ? 33 : -19,
              lightness: index % 2 ? -16 : 12,
            },
          ]),
        ),
      },
    },
    {
      name: 'original',
      params: {
        output: 'technical-original',
        userExposureEv: 1,
        userContrast: 40,
      },
    },
  )
  for (const [role, transfer, legal] of [
    ['display-look', 'srgb', false],
    ['scene-creative', 'n-log', false],
    ['combined-look-output', 's-log3', true],
    ['technical-output', 'acescct', false],
  ]) {
    for (const intensity of [0.71, 1])
      result.push({
        name: `lut-${role}${intensity === 1 ? '-full' : ''}`,
        lut: makeLut(role, transfer, legal),
        params: { intensity },
      })
  }
  for (const size of [2, 25]) {
    const { data } = makeLut('technical-output', 'v-log', false, size)
    const rows = [
      'TITLE "LUMIX grid"',
      '#LUMIXPHOTOSTYLE VLOG',
      `LUT_3D_SIZE ${size}`,
    ]
    for (let i = 0; i < data.length; i += 3)
      rows.push(`${data[i]} ${data[i + 1]} ${data[i + 2]}`)
    const table = parseCubeLUT(rows.join('\n'))
    result.push({
      name: `lumix-vlog-${size}`,
      lut: {
        ...table,
        selection: {
          role: 'technical-output',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'srgb',
          outputRange: 'full',
        },
      },
      params: { intensity: 1 },
    })
  }
  result.push({
    name: 'look-grid-64',
    lut: makeLut('technical-output', 'v-log', false, 64),
    params: { intensity: 1 },
  })
  // Display looks may declare a wider output gamut; export converts it to sRGB.
  for (const outputGamut of ['display-p3', 'rec2020']) {
    const wide = makeLut('display-look', 'srgb')
    wide.selection.outputGamut = outputGamut
    result.push({
      name: `lut-display-look-${outputGamut}-output`,
      lut: wide,
      params: { intensity: 1 },
    })
  }
  // An HDR (PQ or HLG) output: the SDR picture rolls the LUT's light off
  // through the EETF, over adjusted user color.
  for (const transfer of ['pq', 'hlg']) {
    for (const intensity of [0.71, 1])
      result.push({
        name: `lut-hdr-output-${transfer}${intensity === 1 ? '-full' : ''}`,
        lut: makeHdrOutputLut(transfer),
        params: { ...ADJUSTED_USER_COLOR, intensity },
      })
  }
  const domain = makeLut()
  domain.domainMin = [-0.15, -0.05, -0.2]
  domain.domainMax = [0.7, 0.9, 0.8]
  result.push({
    name: 'lut-nonunit-domain',
    lut: domain,
    params: { intensity: 1 },
  })
  for (const transfer of transferIds) {
    const input = makeLut(
      [
        'srgb',
        'bt709',
        'gamma24',
        'gamma18',
        'gamma22',
        'rec2020',
      ].includes(transfer)
        ? 'display-look'
        : 'technical-output',
      transfer,
    )
    const output = makeLut('display-look', 'srgb')
    output.selection.outputTransfer = transfer
    result.push(
      {
        name: `transfer-input-${transfer}`,
        lut: input,
        params: { intensity: 1 },
      },
      {
        name: `transfer-output-${transfer}`,
        lut: output,
        params: { intensity: 1 },
      },
    )
  }
  const linearDisplay = makeLut('display-look', 'srgb')
  linearDisplay.selection.outputTransfer = 'linear'
  result.push({
    name: 'lut-display-linear-output',
    lut: linearDisplay,
    params: { ...ADJUSTED_USER_COLOR, intensity: 0.63 },
  })
  // Each display input reads the clipped sRGB base in its own table space.
  // Every role decodes an output in these spaces back to display light.
  for (const [gamut, transfer] of [
    ['display-p3', 'srgb'],
    ['adobe-rgb', 'gamma22'],
    ['prophoto-rgb', 'gamma18'],
    ['rec2020', 'rec2020'],
    ['srgb-rec709', 'linear'],
  ]) {
    for (const role of [
      'display-look',
      'technical-output',
      'combined-look-output',
      'scene-creative',
    ]) {
      if (transfer === 'linear' && role !== 'display-look') continue
      const display = role === 'display-look'
      const lut = makeLut(role, display ? transfer : 'v-log')
      if (display) lut.selection.inputGamut = gamut
      lut.selection.outputGamut = gamut
      lut.selection.outputTransfer = transfer
      result.push({
        name: `space-${role}-${gamut}-${transfer}`,
        lut,
        params: { intensity: 0.71 },
        ...(display && { referenceRgb8: displaySpaceRgb8[gamut] }),
      })
    }
  }
  for (const transfer of ['pq', 'hlg']) {
    const lut = makeLut('display-look', 'gamma22')
    lut.selection.inputGamut = 'adobe-rgb'
    lut.selection.outputGamut = 'rec2020'
    lut.selection.outputTransfer = transfer
    result.push({
      name: `space-display-adobe-to-${transfer}`,
      lut,
      params: { intensity: 1 },
    })
  }
  result.push(...refusedLutScenarios())
  return result
}

/** A Rec.2100 output LUT from ACEScct, in PQ or HLG. */
export function makeHdrOutputLut(transfer) {
  const lut = makeLut('combined-look-output', 'acescct')
  lut.selection.outputGamut = 'rec2020'
  lut.selection.outputTransfer = transfer
  return lut
}

/**
 * Custom LUTs whose contract export refuses, at partial strength over adjusted
 * user color. The preview drops only the look: it keeps the user color and the
 * RAW render exposure, and export keeps refusing the selection.
 */
export function refusedLutScenarios() {
  const linearTechnical = makeLut('technical-output', 'acescct')
  linearTechnical.selection.outputGamut = 'rec2020'
  linearTechnical.selection.outputTransfer = 'linear'
  const unknownRange = makeLut('display-look', 'srgb')
  unknownRange.selection.outputRange = 'unknown'
  const missingOutput = makeLut('combined-look-output', 's-log3', true)
  missingOutput.selection.outputTransfer = undefined
  const unconfirmed = makeLut('scene-creative', 'n-log')
  unconfirmed.selection = null
  return [
    ['technical-linear-output', linearTechnical, 0.37],
    ['output-range-unknown', unknownRange, 0.81],
    ['output-profile-missing', missingOutput, 0.52],
    ['input-unconfirmed', unconfirmed, 0.44],
  ].map(([name, lut, intensity]) => ({
    name: `lut-refused-${name}`,
    lut,
    params: { ...ADJUSTED_USER_COLOR, intensity },
    exportRefused: true,
  }))
}

export function pixelDiff(actual, expected) {
  if (actual.length !== expected.length)
    throw new Error(
      `PIXEL_LENGTH_MISMATCH: ${actual.length} vs ${expected.length}`,
    )
  let max = 0
  let sum = 0
  let squared = 0
  let count = 0
  let changed = 0
  let nonfinite = 0
  for (let index = 0; index < actual.length; index++) {
    if (index % 4 === 3) continue
    const error = Math.abs(actual[index] - expected[index])
    if (!Number.isFinite(error)) nonfinite++
    max = Math.max(max, error)
    sum += error
    squared += error * error
    count++
    if (error > 0) changed++
  }
  return {
    max,
    mean: sum / count,
    rms: Math.sqrt(squared / count),
    changed,
    samples: count,
    nonfinite,
  }
}

/** Quantize processed float RGBA the way the canvas and JPEG encoder do. */
export function toDisplayBytes(pixels) {
  const bytes = new Uint8ClampedArray(pixels.length)
  for (let index = 0; index < pixels.length; index++)
    bytes[index] = Math.round(pixels[index] * 255)
  return bytes
}

export function readCanvas(canvas) {
  const copy = document.createElement('canvas')
  copy.width = canvas.width
  copy.height = canvas.height
  const context = copy.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('VALIDATION_2D_CONTEXT_MISSING')
  context.drawImage(canvas, 0, 0)
  return context.getImageData(0, 0, copy.width, copy.height).data
}

export async function readPresentedCanvas(canvas) {
  // Read the compositor screenshot, since WebGPU's drawing buffer may already
  // have been recycled after presentation even while the visible image remains.
  const base64 = await window.__captureValidationCanvas(
    canvas.dataset.validationId,
  )
  const bytes = Uint8Array.from(atob(base64), (character) =>
    character.charCodeAt(0),
  )
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: 'image/png' }),
  )
  const copy = document.createElement('canvas')
  copy.width = bitmap.width
  copy.height = bitmap.height
  const context = copy.getContext('2d')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return context.getImageData(0, 0, copy.width, copy.height).data
}

export function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const percentile = (p) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
  return {
    count: values.length,
    min: sorted[0],
    median: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1),
    mean: values.reduce((a, b) => a + b, 0) / values.length,
  }
}
