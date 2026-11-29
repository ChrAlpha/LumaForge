import type {
  ColorGamutId,
  LUTGridSize,
  ParsedLUT,
  TransferFunctionId,
} from '@lumaforge/luma-color-runtime'

import type { AdobeRgbTable } from './adobe-rgbtable'
import { AdobeRgbTableError } from './adobe-rgbtable'
import { readAdobeXmp } from './adobe-xmp-reader'

function tableSignal({ primaries, gamma }: AdobeRgbTable) {
  const gamuts = {
    srgb: 'srgb-rec709',
    'adobe-rgb': 'adobe-rgb',
    prophoto: 'prophoto-rgb',
    p3: 'display-p3',
    rec2020: 'rec2020',
  } as const satisfies Record<AdobeRgbTable['primaries'], ColorGamutId>
  const transfers = {
    linear: 'linear',
    srgb: 'srgb',
    gamma18: 'gamma18',
    gamma22: 'gamma22',
    'rec2020-sdk': 'rec2020',
  } as const satisfies Record<AdobeRgbTable['gamma'], TransferFunctionId>
  return { gamut: gamuts[primaries], transfer: transfers[gamma] }
}

// The profile identity, labels and seven Camera Raw Create Profile capability
// flags used by writeAdobeXmp. Additional crs settings need image semantics.
const profileProperties = new Set([
  'PresetType',
  'UUID',
  'Name',
  'Group',
  'RGBTable',
  'SupportsAmount',
  'SupportsColor',
  'SupportsMonochrome',
  'SupportsHighDynamicRange',
  'SupportsNormalDynamicRange',
  'SupportsSceneReferred',
  'SupportsOutputReferred',
])

function tableSamples({ dimensions, divisions, samples }: AdobeRgbTable) {
  const normalized = Float32Array.from(samples, (value) => value / 65535)
  if (dimensions === 3) return normalized
  const grid = new Float32Array(3 * divisions ** 3)
  let index = 0
  for (let b = 0; b < divisions; b++)
    for (let g = 0; g < divisions; g++)
      for (let r = 0; r < divisions; r++) {
        grid[index++] = normalized[3 * r]
        grid[index++] = normalized[3 * g + 1]
        grid[index++] = normalized[3 * b + 2]
      }
  return grid
}

/** Read the profile's table at amount 1 over LumaForge's display base. */
export async function readAdobeXmpLut(
  bytes: Uint8Array,
  sourceName: string,
): Promise<ParsedLUT> {
  const { table, name, crsProperties, fingerprint } = await readAdobeXmp(bytes)
  const refused = crsProperties.filter(
    (local) =>
      !profileProperties.has(local) &&
      !(
        local.startsWith('Table_') &&
        local.slice(6).toLowerCase() === fingerprint
      ),
  )
  if (refused.length)
    throw new AdobeRgbTableError(
      'unsupported-crs-properties',
      refused
        .sort()
        .map((local) => `crs:${local}`)
        .join(', '),
    )
  if (table.gamut === 'extend')
    throw new AdobeRgbTableError('unsupported-gamut-extend')
  const { gamut, transfer } = tableSignal(table)
  return {
    title: name ?? sourceName,
    sourceName,
    comments: [],
    // The RGBTable reader checked 2–64 for 3D and 2–65 for 1D.
    size: table.divisions as LUTGridSize,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data: tableSamples(table),
    profileResolution: {
      kind: 'confirmed',
      confidence: 'metadata',
      contract: {
        role: 'display-look',
        inputGamut: gamut,
        inputTransfer: transfer,
        inputRange: 'full',
        outputGamut: gamut,
        outputTransfer: transfer,
        outputRange: 'full',
      },
    },
  }
}
