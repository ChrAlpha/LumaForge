import type { LUTContractSelection } from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  generateIdentityLUT,
} from '@lumaforge/luma-color-runtime'

export function tableLook(
  contract: LUTContractSelection = {
    role: 'display-look',
    inputProfile: 'display-srgb',
  },
) {
  const result = createTableLook(generateIdentityLUT(17), contract)
  if (!result.ok) throw new Error(result.issues[0].message)
  return result.look
}
