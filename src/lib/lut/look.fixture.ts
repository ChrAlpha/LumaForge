import type { LUTContractSelection } from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  generateIdentityLUT,
} from '@lumaforge/luma-color-runtime'
import { IdentifiedLook } from '@lumaforge/render-engine/manifest'

export function testLook(
  contract: LUTContractSelection = {
    role: 'display-look',
    inputProfile: 'display-srgb',
  },
  table = generateIdentityLUT(17),
) {
  const result = createTableLook(table, contract)
  if (!result.ok) throw new Error(result.issues[0].message)
  return new IdentifiedLook(result.look)
}

export function testBrowserTable(size: number) {
  return { ...generateIdentityLUT(size), fingerprint: `test-identity-${size}` }
}
