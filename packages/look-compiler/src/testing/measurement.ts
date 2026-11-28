import type { Look, LUTContractSelection } from '@lumaforge/luma-color-runtime'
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
  constantCode?: number,
): Look {
  const table = generateIdentityLUT(17)
  if (constantCode !== undefined) table.data.fill(constantCode / 255)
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
    target: { id: 'panasonic-lumix-cube', version: 1, options: {} },
    encoding: band,
    pipeline: { encodedSrgb: band, model: spec },
  }
}
