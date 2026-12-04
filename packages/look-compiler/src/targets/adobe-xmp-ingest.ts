import type { LUTGridSize, ParsedLUT } from '@lumaforge/luma-color-runtime'
import { adobeRgbTableSignal } from '@lumaforge/luma-color-runtime'

import type { AdobeRgbTable } from './adobe-rgbtable'
import { AdobeRgbTableError } from './adobe-rgbtable'
import { readAdobeXmp } from './adobe-xmp-reader'

/** The table as a normalized 3D grid, red fastest; a 1D table as its exact 3D equivalent. */
export function adobeTableGrid({
  dimensions,
  divisions,
  samples,
}: Pick<AdobeRgbTable, 'dimensions' | 'divisions' | 'samples'>): Float32Array {
  const normalized = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) normalized[i] = samples[i] / 65535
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

/** Camera Raw settings the RGBTable model cannot represent, as a refusal. */
export function assertTableOnlyProfile({
  table,
  unsupportedCrsProperties,
}: {
  table: AdobeRgbTable
  unsupportedCrsProperties: readonly string[]
}) {
  if (unsupportedCrsProperties.length)
    throw new AdobeRgbTableError(
      'unsupported-crs-properties',
      unsupportedCrsProperties.join(', '),
    )
  if (table.gamut === 'extend')
    throw new AdobeRgbTableError('unsupported-gamut-extend')
}

/** Read the profile's table at amount 1 over LumaForge's display base. */
export async function readAdobeXmpLut(
  bytes: Uint8Array,
  sourceName: string,
): Promise<ParsedLUT> {
  const profile = await readAdobeXmp(bytes)
  assertTableOnlyProfile(profile)
  const { table, name } = profile
  const { gamut, transfer } = adobeRgbTableSignal(table)
  return {
    title: name ?? sourceName,
    sourceName,
    comments: [],
    // The RGBTable reader checked 2–64 for 3D and 2–65 for 1D.
    size: table.divisions as LUTGridSize,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data: adobeTableGrid(table),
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
