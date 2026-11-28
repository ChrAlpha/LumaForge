import type {
  ColorTriplet,
  Look,
  LUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  generateIdentityLUT,
} from '@lumaforge/luma-color-runtime'

import type { TargetModelRef } from '../fidelity-layer'
import type { LookFidelityInput } from '../report'

export const spec: TargetModelRef = {
  id: 'test-model',
  version: 1,
  validation: 'spec',
}

export function tableLook(
  contract: LUTContractSelection = {
    role: 'display-look',
    inputProfile: 'display-srgb',
  },
  constantEncoded?: number | ColorTriplet,
): Look {
  const table = generateIdentityLUT(17)
  if (typeof constantEncoded === 'number') table.data.fill(constantEncoded)
  else if (constantEncoded) {
    for (let i = 0; i < table.data.length; i += 3)
      table.data.set(constantEncoded, i)
  }
  const result = createTableLook(table, contract)
  if (!result.ok) throw new Error(result.issues[0].message)
  return result.look
}

export function measurement(
  look: Look,
  intensity: number,
  band: Float64Array,
): LookFidelityInput {
  return {
    look,
    intensity,
    artifact: null,
    exact_eligibility: { nodes: 'copied' },
    target: { id: 'panasonic-lumix-cube', version: 1, options: {} },
    encoding: band,
    pipeline: { encodedSrgb: band, model: spec },
  }
}
