import { generateIdentityLUT } from './cube-parser'
import { createTableLook } from './look'
import type { LUTContractSelection } from './types'

export function tableLook(
  selection: LUTContractSelection = {
    role: 'display-look',
    inputProfile: 'display-srgb',
  },
  table = generateIdentityLUT(17),
) {
  const result = createTableLook(table, selection)
  if (!result.ok)
    throw new Error(result.issues.map((issue) => issue.message).join(' '))
  return result.look
}
