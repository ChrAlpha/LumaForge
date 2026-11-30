import type { UncheckedContractSelection } from './lut-contract'
import { buildStoredContractSelection } from './lut-contract'
import { getLUTColorProfile } from './registry'
import type { LUTContractResolution } from './types'

export type CubeFormat = 'cube' | 'lumix-cube'

// Panasonic DC-L10 Operating Instructions, "LUT Library": 2–33 points, full-range
// LUTs, and #LUMIXPHOTOSTYLE below TITLE. The untagged SDR base is V-Log.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html
export const LUMIX_MAX_GRID = 33
export type LumixGridSize =
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23
  | 24
  | 25
  | 26
  | 27
  | 28
  | 29
  | 30
  | 31
  | 32
  | typeof LUMIX_MAX_GRID

export function isLumixGrid(size: unknown): size is LumixGridSize {
  return (
    typeof size === 'number' &&
    Number.isInteger(size) &&
    size >= 2 &&
    size <= LUMIX_MAX_GRID
  )
}

// Listed Photo Style settings in the DC-L10 manual above and the DC-S1RM2 manual.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-S1RM2/html/DC-S1RM2_DVQP3245_eng/0077.html
const photoStyles = new Set([
  'STD',
  'STDHLG',
  'VIVD',
  'NAT',
  'LCLAS',
  'LCLASN',
  'LCLASG',
  'FLAT',
  'LAND',
  'PORT',
  'MONO',
  'MONOHLG',
  'LMONO',
  'LMONOD',
  'LMONOS',
  'LEICAMONO',
  'CNEA2',
  'CNED2',
  'CNEV2',
  '709L',
  'VLOG',
  'HLG',
  '2100HLG',
  '2100HLGF',
])

// The Panasonic manual shows a quoted TITLE immediately above the Photo Style tag.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-S1RM2/html/DC-S1RM2_DVQP3245_eng/0077.html
// Adobe Cube LUT Specification 1.0, §§4, 5.3, 5.6: printable Basic Latin,
// a quoted string and at most 250 bytes per line. Reserve '#' for LUMIX directives.
// https://kono.phpage.fr/images/a/a1/Adobe-cube-lut-specification-1.0.pdf
const maxTitleLine = 250
const maxTitleText = maxTitleLine - 'TITLE ""'.length

function isTitleCharacter(char: string): boolean {
  return char >= ' ' && char <= '~' && char !== '"' && char !== '#'
}

export function formatLumixTitleLine(title: string): string {
  const text = Array.from(title, (char) =>
    isTitleCharacter(char) ? char : ' ',
  )
    .join('')
    .trim()
    .slice(0, maxTitleText)
    .trimEnd()
  return `TITLE "${text || 'Look'}"`
}

function isTitleLine(line: string): boolean {
  if (line.length > maxTitleLine) return false
  const title = /^[ \t]*TITLE[ \t]+"([^"]*)"[ \t]*$/.exec(line)
  return !!title && Array.from(title[1]).every(isTitleCharacter)
}

export class LumixPhotoStyleError extends Error {
  readonly code = 'lumix-photo-style-invalid'
  constructor(line: number) {
    super(
      `lumix-photo-style-invalid at line ${line}: put one #LUMIXPHOTOSTYLE tag directly below TITLE with a listed setting.`,
    )
  }
}

export function lumixPhotoStyle(
  lines: readonly string[],
  format?: CubeFormat,
): string | undefined {
  let titleLine = -2
  let dataStarted = false
  let style: string | undefined
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim()
    if (/#\s*LUMIXPHOTOSTYLE\b/i.test(line)) {
      const value = /^#LUMIXPHOTOSTYLE ([A-Z0-9]+)$/.exec(line)?.[1]
      if (
        style ||
        dataStarted ||
        i !== titleLine + 1 ||
        !value ||
        !photoStyles.has(value)
      )
        throw new LumixPhotoStyleError(i + 1)
      style = value
    } else if (isTitleLine(raw)) {
      if (!dataStarted) titleLine = i
    } else if (/^[+.0-9-]/.test(line)) dataStarted = true
  }
  return style ?? (format === 'lumix-cube' ? 'VLOG' : undefined)
}

const vlog = getLUTColorProfile('panasonic-vgamut-vlog')!

export function lumixProfileResolution(style: string): LUTContractResolution {
  return style === 'VLOG'
    ? { kind: 'recommended', recommendations: [vlog] }
    : { kind: 'unknown' }
}

export function buildCubeContractSelection(
  selection: UncheckedContractSelection,
  style?: string,
): ReturnType<typeof buildStoredContractSelection> {
  const contract = buildStoredContractSelection(
    style === 'VLOG'
      ? { inputProfile: vlog.id, inputRange: vlog.inputRange, ...selection }
      : selection,
  )
  if (!style || !contract.ok) return contract
  const { role, inputGamut, inputTransfer, inputRange } = contract.value
  if (style === 'VLOG') {
    if (
      inputGamut === vlog.inputGamut &&
      inputTransfer === vlog.inputTransfer &&
      inputRange === vlog.inputRange
    )
      return contract
  } else if (role === 'display-look') return contract
  return {
    ok: false,
    issues: [
      {
        code: 'unsupported-contract',
        message:
          style === 'VLOG'
            ? 'The LUMIX VLOG base requires full-range V-Log/V-Gamut input.'
            : 'A rendered LUMIX Photo Style requires a user-confirmed display-look contract.',
      },
    ],
  }
}
