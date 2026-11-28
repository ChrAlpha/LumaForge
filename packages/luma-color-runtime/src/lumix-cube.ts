import { buildStoredContractSelection } from './lut-contract'
import { getLUTColorProfile } from './registry'
import type { LUTContractResolution, LUTContractSelection } from './types'

export type CubeFormat = 'cube' | 'lumix-cube'

// Panasonic DC-L10 Operating Instructions, "LUT Library": 2–33 points, full-range
// LUTs, and #LUMIXPHOTOSTYLE below TITLE. The untagged SDR base is V-Log.
// https://eww.pavc.panasonic.co.jp/dscoi/DC-L10/html/DC-L10_DVQP3497_eng/0077.html
export const LUMIX_MAX_GRID = 33
export function isLumixGrid(size: unknown): size is number {
  return (
    typeof size === 'number' &&
    Number.isInteger(size) &&
    size >= 2 &&
    size <= LUMIX_MAX_GRID
  )
}

export function lumixPhotoStyle(
  content: string,
  format?: CubeFormat,
): string | undefined {
  const tags = content.matchAll(/^[ \t]*#LUMIXPHOTOSTYLE\b([^\r\n]*)/gm)
  let style: string | undefined
  for (const match of tags) {
    if (style || !/^ [A-Z0-9]+[ \t]*$/i.test(match[1]))
      throw new Error('Invalid or repeated #LUMIXPHOTOSTYLE declaration.')
    style = match[1].trim()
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
  selection: Readonly<Partial<Record<keyof LUTContractSelection, unknown>>>,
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
