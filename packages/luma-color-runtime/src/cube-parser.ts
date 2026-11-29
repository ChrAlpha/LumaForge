import type { CubeFormat, LumixGridSize } from './lumix-cube'
import {
  isLumixGrid,
  lumixPhotoStyle,
  lumixProfileResolution,
} from './lumix-cube'
import { resolveLUTProfile } from './lut-profile-resolution'
import type { LUTContractResolution } from './types'

export type LUTGridSize =
  | LumixGridSize
  | 34
  | 35
  | 36
  | 37
  | 38
  | 39
  | 40
  | 41
  | 42
  | 43
  | 44
  | 45
  | 46
  | 47
  | 48
  | 49
  | 50
  | 51
  | 52
  | 53
  | 54
  | 55
  | 56
  | 57
  | 58
  | 59
  | 60
  | 61
  | 62
  | 63
  | 64
  | 65

export interface ParsedLUT {
  title: string
  /** The TITLE directive before filename or presentation defaults. */
  declaredTitle?: string
  lumixPhotoStyle?: string
  sourceName?: string
  comments: string[]
  size: LUTGridSize
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  data: Float32Array
  profileResolution: LUTContractResolution
  /** SHA-256 of the source .cube bytes when the caller recorded it (content identity for manifests). */
  sha256?: string
}

export interface ParseCubeOptions {
  format?: CubeFormat
  /** Persisted interpretation takes precedence over format detection on fresh input. */
  recordedFormat?: CubeFormat
  sourceName?: string
}

const CUBE_FLOAT_PATTERN = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?'
const CUBE_NUMBER_RE = new RegExp(`^${CUBE_FLOAT_PATTERN}$`, 'i')
const CUBE_DATA_LINE_RE = new RegExp(
  `^${CUBE_FLOAT_PATTERN}\\s+${CUBE_FLOAT_PATTERN}\\s+${CUBE_FLOAT_PATTERN}$`,
  'i',
)
const KEYWORD_RE = /^[A-Z_]\w*/i
const NONFINITE_KEYWORD_RE = /^(?:nan|inf(?:inity)?)$/i
const TABLE_DIRECTIVES = new Set([
  'LUT_3D_SIZE',
  'LUT_1D_SIZE',
  'DOMAIN_MIN',
  'DOMAIN_MAX',
  'LUT_3D_INPUT_RANGE',
])
const SUPPORTED_LUT_SIZES = [17, 33, 65] as const
function isGenericGrid(
  size: number,
): size is (typeof SUPPORTED_LUT_SIZES)[number] {
  const candidates: readonly number[] = SUPPORTED_LUT_SIZES
  return candidates.includes(size)
}

export function isSupportedLUTSize(size: unknown): size is LUTGridSize {
  return (
    typeof size === 'number' &&
    Number.isInteger(size) &&
    size >= 2 &&
    size <= 65
  )
}

export function lutTableSampleCount(size: number): number {
  return size ** 3 * 3
}

const MAX_SIGNIFICANT_DIGITS = 20

function invalidData(lineIndex: number, line: string): Error {
  return new Error(`Invalid data at line ${lineIndex + 1}: ${line}`)
}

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
      throw invalidData(lineIndex, line)
    }
  }
  const value = Number(token)
  if (!Number.isFinite(value)) throw invalidData(lineIndex, line)
  return value
}

function stripCubeExtension(name: string): string {
  return name.replace(/\.cube$/i, '')
}

export function parseCubeLUT(
  content: string,
  options: ParseCubeOptions = {},
): ParsedLUT {
  const lines = content.split(/\r?\n/)
  const format = options.recordedFormat ?? options.format
  const photoStyle =
    options.recordedFormat === 'cube'
      ? undefined
      : /lumixphotostyle/i.test(content)
        ? lumixPhotoStyle(lines, format)
        : format === 'lumix-cube'
          ? 'VLOG'
          : undefined

  let title = ''
  let size: LUTGridSize | 0 = 0
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  const declarationLines = new Map<string, number>()
  let dataStarted = false
  let inputRange: [number, number] | undefined
  const comments: string[] = []
  const dataLineIndices: number[] = []

  for (const [lineIndex, rawLine] of lines.entries()) {
    const line = rawLine.trim()

    if (!line) continue
    if (line.startsWith('#')) {
      const comment = line.replace(/^#+\s?/, '').trim()
      if (comment) comments.push(comment)
      continue
    }

    if (/^TITLE(?:\s|$)/.test(line)) {
      const match = line.match(/TITLE\s+"?([^"]*)"?/)
      if (match) title = match[1]
      continue
    }

    // Inline comments do not contribute values or structured metadata.
    const hash = line.indexOf('#')
    const statement = hash === -1 ? line : line.slice(0, hash).trimEnd()
    const keyword = KEYWORD_RE.exec(statement)?.[0]
    if (!keyword || NONFINITE_KEYWORD_RE.test(keyword)) {
      dataStarted = true
      // Shapers are unsupported, but their rows still end the header.
      if (declarationLines.has('LUT_1D_SIZE')) continue
      if (!CUBE_DATA_LINE_RE.test(statement)) throw invalidData(lineIndex, line)
      if (!size)
        throw new Error(
          `Invalid .cube file: LUT_3D_SIZE not found before data at line ${lineIndex + 1}: ${line}`,
        )
      dataLineIndices.push(lineIndex)
      lines[lineIndex] = statement
      continue
    }

    if (!TABLE_DIRECTIVES.has(keyword)) continue
    if (dataStarted)
      throw new Error(
        `${keyword} follows RGB data at line ${lineIndex + 1}: ${line}`,
      )
    if (declarationLines.has(keyword))
      throw new Error(`Repeated ${keyword} at line ${lineIndex + 1}: ${line}`)
    declarationLines.set(keyword, lineIndex)
    if (declarationLines.has('LUT_1D_SIZE')) continue
    const [name, ...tokens] = statement.split(/\s+/)
    if (name !== keyword) throw invalidData(lineIndex, line)
    if (keyword === 'LUT_3D_SIZE') {
      if (tokens.length !== 1 || !/^[+-]?\d+$/.test(tokens[0]))
        throw invalidData(lineIndex, line)
      const declared = parseCubeNumber(tokens[0], lineIndex, line)
      const acceptsGrid = photoStyle ? isLumixGrid : isGenericGrid
      if (!acceptsGrid(declared))
        throw new Error(
          `Unsupported LUT size at line ${lineIndex + 1}: ${line}. Supported sizes: ${photoStyle ? '2–33' : SUPPORTED_LUT_SIZES.join(', ')}.`,
        )
      size = declared
    } else {
      const isRange = keyword === 'LUT_3D_INPUT_RANGE'
      if (
        tokens.length !== (isRange ? 2 : 3) ||
        !tokens.every((token) => CUBE_NUMBER_RE.test(token))
      )
        throw invalidData(lineIndex, line)
      const [first, second, third] = tokens.map((token) =>
        parseCubeNumber(token, lineIndex, line),
      )
      if (isRange) inputRange = [first, second]
      else if (keyword === 'DOMAIN_MIN') domainMin = [first, second, third]
      else domainMax = [first, second, third]
    }
  }

  const shaperLine = declarationLines.get('LUT_1D_SIZE')
  if (shaperLine !== undefined) {
    throw new Error(
      `Unsupported .cube file: 1D shaper LUTs (LUT_1D_SIZE) are not supported at line ${shaperLine + 1}: ${lines[shaperLine].trim()}`,
    )
  }
  if (size === 0) {
    throw new Error('Invalid .cube file: LUT_3D_SIZE not found')
  }

  // LUT_3D_INPUT_RANGE is the same domain on every channel.
  if (inputRange) {
    const [rangeMin, rangeMax] = inputRange
    if (
      (declarationLines.has('DOMAIN_MIN') ||
        declarationLines.has('DOMAIN_MAX')) &&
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

  const sampleCount = lutTableSampleCount(size)
  const expectedEntries = sampleCount / 3
  if (dataLineIndices.length !== expectedEntries) {
    throw new Error(
      `Invalid .cube file: expected ${expectedEntries} entries, got ${dataLineIndices.length}`,
    )
  }

  const data = new Float32Array(sampleCount)

  for (let i = 0; i < expectedEntries; i++) {
    const lineIndex = dataLineIndices[i]
    const line = lines[lineIndex]
    const tokens = line.split(/\s+/)
    for (let channel = 0; channel < 3; channel++) {
      const sample = Math.fround(
        parseCubeNumber(tokens[channel], lineIndex, line),
      )
      if (!Number.isFinite(sample)) throw invalidData(lineIndex, line)
      data[i * 3 + channel] = sample
    }
  }

  const resolvedTitle =
    title ||
    (options.sourceName
      ? stripCubeExtension(options.sourceName)
      : 'Untitled LUT')
  const profileResolution = photoStyle
    ? lumixProfileResolution(photoStyle)
    : resolveLUTProfile({
        title: resolvedTitle,
        sourceName: options.sourceName,
        comments,
      })

  return {
    title: resolvedTitle,
    ...(title && { declaredTitle: title }),
    ...(photoStyle && { lumixPhotoStyle: photoStyle }),
    sourceName: options.sourceName,
    comments,
    size,
    domainMin,
    domainMax,
    data,
    profileResolution,
  }
}

export function generateIdentityLUT(size = 33): ParsedLUT {
  if (!isSupportedLUTSize(size))
    throw new RangeError(`Unsupported LUT size: ${size}.`)
  const data = new Float32Array(lutTableSampleCount(size))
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
    profileResolution,
  }
}

export const SUPPORTED_LUT_EXTENSIONS = new Set(['cube'])

export function isSupportedLUT(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase()
  return ext ? SUPPORTED_LUT_EXTENSIONS.has(ext) : false
}
