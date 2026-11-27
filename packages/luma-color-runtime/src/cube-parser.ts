import { resolveLUTProfile } from './lut-profile-resolution'
import type { LUTContractResolution } from './types'

export interface ParsedLUT {
  title: string
  sourceName?: string
  comments: string[]
  size: number
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  data: Float32Array
  fingerprint: string
  profileResolution: LUTContractResolution
  /** SHA-256 of the source .cube bytes when the caller recorded it (content identity for manifests). */
  sha256?: string
}

export interface ParseCubeOptions {
  sourceName?: string
}

const CUBE_FLOAT_PATTERN = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?'
const CUBE_DATA_LINE_RE = new RegExp(
  `^${CUBE_FLOAT_PATTERN}\\s+${CUBE_FLOAT_PATTERN}\\s+${CUBE_FLOAT_PATTERN}(?:\\s|$)`,
  'i',
)
const DOMAIN_MIN_RE = new RegExp(
  `DOMAIN_MIN\\s+(${CUBE_FLOAT_PATTERN})\\s+(${CUBE_FLOAT_PATTERN})\\s+(${CUBE_FLOAT_PATTERN})`,
  'i',
)
const DOMAIN_MAX_RE = new RegExp(
  `DOMAIN_MAX\\s+(${CUBE_FLOAT_PATTERN})\\s+(${CUBE_FLOAT_PATTERN})\\s+(${CUBE_FLOAT_PATTERN})`,
  'i',
)
const INPUT_RANGE_3D_RE = new RegExp(
  `LUT_3D_INPUT_RANGE\\s+(${CUBE_FLOAT_PATTERN})\\s+(${CUBE_FLOAT_PATTERN})`,
  'i',
)

const MAX_SIGNIFICANT_DIGITS = 20

function parseCubeNumber(
  token: string,
  lineIndex: number,
  line: string,
): number {
  if (token.length > MAX_SIGNIFICANT_DIGITS) {
    // Decimal-to-Number rounding is implementation-defined beyond 20
    // digits between the first and last nonzero digits of the significand.
    const significand = token.split(/e/i, 1)[0].replace('.', '')
    const first = significand.search(/[1-9]/)
    if (
      first !== -1 &&
      /[1-9]/.test(significand.slice(first + MAX_SIGNIFICANT_DIGITS))
    ) {
      throw new Error(`Invalid data at line ${lineIndex + 1}: ${line}`)
    }
  }
  return Number.parseFloat(token)
}

function stripCubeExtension(name: string): string {
  return name.replace(/\.cube$/i, '')
}

function createStableHash(value: string): string {
  let hash = 0x811C9DC5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x0100_0193)
  }

  return (hash >>> 0).toString(36)
}

function createLUTFingerprint(input: {
  content?: string
  title: string
  size: number
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  comments: string[]
  data: Float32Array
}): string {
  const fullData =
    input.content ??
    Array.from(input.data, (value) => value.toPrecision(8)).join(',')
  const fingerprintSource = [
    input.title,
    input.size,
    input.domainMin.join(','),
    input.domainMax.join(','),
    input.comments.join('\n'),
    input.data.length,
    fullData,
  ].join('')

  return `lut-${createStableHash(fingerprintSource)}`
}

export function parseCubeLUT(
  content: string,
  options: ParseCubeOptions = {},
): ParsedLUT {
  const lines = content.split(/\r?\n/)

  let title = ''
  let size = 0
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  let domainDeclared = false
  let inputRange: [number, number] | undefined
  const comments: string[] = []
  const dataLineIndices: number[] = []
  let inData = false

  for (const [lineIndex, rawLine] of lines.entries()) {
    const line = rawLine.trim()

    if (!line) continue
    if (line.startsWith('#')) {
      const comment = line.replace(/^#+\s?/, '').trim()
      if (comment) comments.push(comment)
      continue
    }

    if (line.startsWith('TITLE')) {
      const match = line.match(/TITLE\s+"?([^"]*)"?/)
      if (match) title = match[1]
      continue
    }

    if (line.startsWith('LUT_3D_SIZE')) {
      const match = line.match(/LUT_3D_SIZE\s+(\d+)/)
      if (match) size = parseCubeNumber(match[1], lineIndex, line)
      inData = true
      continue
    }

    if (line.startsWith('DOMAIN_MIN') || line.startsWith('DOMAIN_MAX')) {
      const isMin = line.startsWith('DOMAIN_MIN')
      const match = line.match(isMin ? DOMAIN_MIN_RE : DOMAIN_MAX_RE)
      if (match) {
        domainDeclared = true
        const domain: [number, number, number] = [
          parseCubeNumber(match[1], lineIndex, line),
          parseCubeNumber(match[2], lineIndex, line),
          parseCubeNumber(match[3], lineIndex, line),
        ]
        if (isMin) domainMin = domain
        else domainMax = domain
      }
      continue
    }

    // A shaper's rows precede the 3D rows; reading them as 3D entries would
    // shift the whole lattice, so a shaper LUT is refused rather than misread.
    if (line.startsWith('LUT_1D_SIZE')) {
      throw new Error(
        'Unsupported .cube file: 1D shaper LUTs (LUT_1D_SIZE) are not supported',
      )
    }

    if (line.startsWith('LUT_3D_INPUT_RANGE')) {
      const match = line.match(INPUT_RANGE_3D_RE)
      if (match) {
        inputRange = [
          parseCubeNumber(match[1], lineIndex, line),
          parseCubeNumber(match[2], lineIndex, line),
        ]
      }
      continue
    }

    if (line.startsWith('LUT_1D_INPUT_RANGE')) {
      continue
    }

    if (inData && CUBE_DATA_LINE_RE.test(line)) {
      dataLineIndices.push(lineIndex)
    }
  }

  if (size === 0) {
    throw new Error('Invalid .cube file: LUT_3D_SIZE not found')
  }

  // LUT_3D_INPUT_RANGE is the same domain on every channel.
  if (inputRange) {
    const [rangeMin, rangeMax] = inputRange
    if (
      domainDeclared &&
      (domainMin.some((value) => value !== rangeMin) ||
        domainMax.some((value) => value !== rangeMax))
    ) {
      throw new Error(
        'Invalid .cube file: LUT_3D_INPUT_RANGE contradicts DOMAIN_MIN/DOMAIN_MAX',
      )
    }
    domainMin = [rangeMin, rangeMin, rangeMin]
    domainMax = [rangeMax, rangeMax, rangeMax]
  }

  const expectedEntries = size * size * size
  if (dataLineIndices.length < expectedEntries) {
    throw new Error(
      `Invalid .cube file: expected ${expectedEntries} entries, got ${dataLineIndices.length}`,
    )
  }

  const data = new Float32Array(size * size * size * 3)

  for (let i = 0; i < expectedEntries; i++) {
    const lineIndex = dataLineIndices[i]
    const line = lines[lineIndex].trim()
    const tokens = line.split(/\s+/, 3)
    for (let channel = 0; channel < 3; channel++) {
      data[i * 3 + channel] = parseCubeNumber(tokens[channel], lineIndex, line)
    }
  }

  const resolvedTitle =
    title ||
    (options.sourceName
      ? stripCubeExtension(options.sourceName)
      : 'Untitled LUT')
  const fingerprint = createLUTFingerprint({
    content,
    title,
    size,
    domainMin,
    domainMax,
    comments,
    data,
  })
  const profileResolution = resolveLUTProfile({
    title: resolvedTitle,
    sourceName: options.sourceName,
    comments,
  })

  return {
    title: resolvedTitle,
    sourceName: options.sourceName,
    comments,
    size,
    domainMin,
    domainMax,
    data,
    fingerprint,
    profileResolution,
  }
}

export function validateLUT(
  lut: Pick<ParsedLUT, 'size' | 'data' | 'domainMin' | 'domainMax'>,
): {
  valid: boolean
  errors: string[]
} {
  if (!lut) return { valid: false, errors: ['A LUT table is required.'] }
  const errors: string[] = []

  if (![17, 33, 65].includes(lut.size)) {
    errors.push(
      `Unsupported LUT size: ${lut.size}. Only 17, 33, and 65 are allowed in phase 1.`,
    )
  }

  if (
    !Array.isArray(lut.domainMin) ||
    !Array.isArray(lut.domainMax) ||
    lut.domainMin.length !== 3 ||
    lut.domainMax.length !== 3 ||
    [0, 1, 2].some(
      (channel) =>
        !Number.isFinite(lut.domainMin[channel]) ||
        !Number.isFinite(lut.domainMax[channel]) ||
        lut.domainMin[channel] >= lut.domainMax[channel],
    )
  ) {
    errors.push(
      'Every LUT domain minimum must be finite and below its finite maximum.',
    )
  }

  // Also accept Float32Arrays produced in another browser realm.
  if (
    !ArrayBuffer.isView(lut.data) ||
    Object.prototype.toString.call(lut.data) !== '[object Float32Array]'
  ) {
    errors.push('LUT samples must be a Float32Array.')
    return { valid: false, errors }
  }

  const expectedLength = lut.size * lut.size * lut.size * 3
  if (lut.data.length !== expectedLength) {
    errors.push(
      `Data length mismatch: expected ${expectedLength}, got ${lut.data.length}`,
    )
  }

  for (let i = 0; i < lut.data.length; i++) {
    if (!Number.isFinite(lut.data[i])) {
      errors.push(`Invalid value at index ${i}: ${lut.data[i]}`)
      break
    }
  }

  return { valid: errors.length === 0, errors }
}

export function generateIdentityLUT(size = 33): ParsedLUT {
  const data = new Float32Array(size * size * size * 3)
  const step = 1 / (size - 1)

  let idx = 0
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        data[idx++] = r * step
        data[idx++] = g * step
        data[idx++] = b * step
      }
    }
  }

  const fingerprint = createLUTFingerprint({
    title: 'Identity',
    size,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    comments: [],
    data,
  })
  const profileResolution = resolveLUTProfile({
    title: 'Identity',
    comments: [
      'LUMAFORGE_INPUT_PROFILE=display-srgb',
      'LUMAFORGE_ROLE=display-look',
    ],
  })

  return {
    title: 'Identity',
    comments: [],
    size,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data,
    fingerprint,
    profileResolution,
  }
}

export const SUPPORTED_LUT_EXTENSIONS = new Set(['cube'])

export function isSupportedLUT(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase()
  return ext ? SUPPORTED_LUT_EXTENSIONS.has(ext) : false
}
