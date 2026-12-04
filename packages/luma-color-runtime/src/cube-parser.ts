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

const TAB = 0x09
const LF = 0x0A
const CR = 0x0D
const SPACE = 0x20
const PLUS = 0x2B
const MINUS = 0x2D
const DOT = 0x2E
const ZERO = 0x30
const NINE = 0x39
const UPPER_E = 0x45
const LOWER_E = 0x65
// Every power of ten an IEEE double holds exactly.
const EXACT_POWERS_OF_TEN = [
  1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14,
  1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
]

/**
 * Read the line from `start` into `row` if it is three plain decimals
 * separated and surrounded by spaces or tabs alone, and return where it
 * ends (its LF, or the end of the text); return -1 for any other line, a
 * row or not, and leave it to the general reader. A plain decimal's digits
 * are a safe integer and its decimal exponent is within ±22, so both are
 * exact doubles and one multiplication or division rounds it as `Number`
 * does. (The digits only grow, so a sum that ever lost one ends above the
 * safe integers.)
 */
function readPlainRow(text: string, start: number, row: Float64Array): number {
  let at = start
  let code = text.charCodeAt(at)
  for (let channel = 0; channel < 3; channel++) {
    const separator = at
    while (code === SPACE || code === TAB) code = text.charCodeAt(++at)
    if (channel > 0 && at === separator) return -1
    const negative = code === MINUS
    if (negative || code === PLUS) code = text.charCodeAt(++at)
    const integer = at
    let mantissa = 0
    while (code >= ZERO && code <= NINE) {
      mantissa = mantissa * 10 + (code - ZERO)
      code = text.charCodeAt(++at)
    }
    const integerDigits = at - integer
    // Each digit after the point lowers the exponent by one.
    let exponent = 0
    if (code === DOT) {
      code = text.charCodeAt(++at)
      while (code >= ZERO && code <= NINE) {
        mantissa = mantissa * 10 + (code - ZERO)
        exponent--
        code = text.charCodeAt(++at)
      }
    }
    if (integerDigits === 0 && exponent === 0) return -1
    if (code === UPPER_E || code === LOWER_E) {
      code = text.charCodeAt(++at)
      const negativePower = code === MINUS
      if (negativePower || code === PLUS) code = text.charCodeAt(++at)
      if (code < ZERO || code > NINE) return -1
      let power = 0
      while (code >= ZERO && code <= NINE) {
        power = power * 10 + (code - ZERO)
        code = text.charCodeAt(++at)
      }
      exponent += negativePower ? -power : power
    }
    if (mantissa > Number.MAX_SAFE_INTEGER || exponent < -22 || exponent > 22)
      return -1
    const magnitude =
      exponent < 0
        ? mantissa / EXACT_POWERS_OF_TEN[-exponent]
        : mantissa * EXACT_POWERS_OF_TEN[exponent]
    row[channel] = negative ? -magnitude : magnitude
  }
  while (code === SPACE || code === TAB) code = text.charCodeAt(++at)
  if (code === CR) code = text.charCodeAt(++at)
  else if (at === text.length) return at
  return code === LF ? at : -1
}

export function parseCubeLUT(
  content: string,
  options: ParseCubeOptions = {},
): ParsedLUT {
  const format = options.recordedFormat ?? options.format
  const photoStyle =
    options.recordedFormat === 'cube'
      ? undefined
      : /lumixphotostyle/i.test(content)
        ? lumixPhotoStyle(content.split(/\r?\n/), format)
        : format === 'lumix-cube'
          ? 'VLOG'
          : undefined

  let title = ''
  let size: LUTGridSize | 0 = 0
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  // Each table directive declared, and its line as an error names it.
  const declarations = new Map<string, string>()
  let dataStarted = false
  let inputRange: [number, number] | undefined
  const comments: string[] = []
  let data = new Float32Array(0)
  let entries = 0
  // The rows the plain reader leaves, read once the table's shape holds.
  const generalRows: { entry: number; lineIndex: number; statement: string }[] =
    []
  const row = new Float64Array(3)

  // A line ends at LF, and a CR right before it is not part of it.
  for (
    let lineIndex = 0, lineStart = 0, lineEnd = 0;
    lineStart <= content.length;
    lineIndex++, lineStart = lineEnd + 1
  ) {
    lineEnd = readPlainRow(content, lineStart, row)
    if (lineEnd !== -1) {
      dataStarted = true
      if (declarations.has('LUT_1D_SIZE')) continue
      if (!size)
        throw new Error(
          `Invalid .cube file: LUT_3D_SIZE not found before data at line ${lineIndex + 1}: ${content.slice(lineStart, lineEnd).trim()}`,
        )
      if (entries < data.length / 3) {
        data[entries * 3] = row[0]
        data[entries * 3 + 1] = row[1]
        data[entries * 3 + 2] = row[2]
      }
      entries++
      continue
    }

    const newline = content.indexOf('\n', lineStart)
    lineEnd = newline === -1 ? content.length : newline
    const textEnd =
      newline > lineStart && content.charCodeAt(newline - 1) === CR
        ? newline - 1
        : lineEnd
    const line = content.slice(lineStart, textEnd).trim()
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
      if (declarations.has('LUT_1D_SIZE')) continue
      if (!CUBE_DATA_LINE_RE.test(statement)) throw invalidData(lineIndex, line)
      if (!size)
        throw new Error(
          `Invalid .cube file: LUT_3D_SIZE not found before data at line ${lineIndex + 1}: ${line}`,
        )
      generalRows.push({ entry: entries++, lineIndex, statement })
      continue
    }

    if (!TABLE_DIRECTIVES.has(keyword)) continue
    if (dataStarted)
      throw new Error(
        `${keyword} follows RGB data at line ${lineIndex + 1}: ${line}`,
      )
    if (declarations.has(keyword))
      throw new Error(`Repeated ${keyword} at line ${lineIndex + 1}: ${line}`)
    declarations.set(keyword, `line ${lineIndex + 1}: ${line}`)
    if (declarations.has('LUT_1D_SIZE')) continue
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
      data = new Float32Array(lutTableSampleCount(size))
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

  const shaper = declarations.get('LUT_1D_SIZE')
  if (shaper !== undefined) {
    throw new Error(
      `Unsupported .cube file: 1D shaper LUTs (LUT_1D_SIZE) are not supported at ${shaper}`,
    )
  }
  if (size === 0) {
    throw new Error('Invalid .cube file: LUT_3D_SIZE not found')
  }

  // LUT_3D_INPUT_RANGE is the same domain on every channel.
  if (inputRange) {
    const [rangeMin, rangeMax] = inputRange
    if (
      (declarations.has('DOMAIN_MIN') || declarations.has('DOMAIN_MAX')) &&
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

  const expectedEntries = data.length / 3
  if (entries !== expectedEntries) {
    throw new Error(
      `Invalid .cube file: expected ${expectedEntries} entries, got ${entries}`,
    )
  }

  for (const { entry, lineIndex, statement } of generalRows) {
    const tokens = statement.split(/\s+/)
    for (let channel = 0; channel < 3; channel++) {
      const sample = Math.fround(
        parseCubeNumber(tokens[channel], lineIndex, statement),
      )
      if (!Number.isFinite(sample)) throw invalidData(lineIndex, statement)
      data[entry * 3 + channel] = sample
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
