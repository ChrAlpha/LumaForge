import type {
  LookContract,
  StoredLUTContractSelection,
  UncheckedContractSelection,
} from '@lumaforge/luma-color-runtime'
import { z } from 'zod'

const CONTRACT_ROLES = [
  'display-look',
  'scene-creative',
  'technical-output',
  'combined-look-output',
] as const
const CONTRACT_RANGES = ['full', 'legal', 'unknown'] as const

/**
 * An `lmfg.contract.v1` file: a look's color contract as a user, an agent or
 * a look export states it. Only the fields it names are supplied; the
 * contract rules check them.
 */
export const ContractFileSchema = z.strictObject({
  role: z.enum(CONTRACT_ROLES),
  input_profile: z.string().min(1).optional(),
  input_gamut: z.string().min(1).optional(),
  input_transfer: z.string().min(1).optional(),
  input_range: z.enum(CONTRACT_RANGES).optional(),
  output_gamut: z.string().min(1).optional(),
  output_transfer: z.string().min(1).optional(),
  output_range: z.enum(CONTRACT_RANGES).optional(),
})

export type ContractFile = z.output<typeof ContractFileSchema>

/** The selection a contract file supplies, naming only the fields it states. */
export function contractFileSelection(
  file: ContractFile,
): UncheckedContractSelection {
  return {
    role: file.role,
    ...(Object.hasOwn(file, 'input_profile') && {
      inputProfile: file.input_profile,
    }),
    ...(Object.hasOwn(file, 'input_gamut') && {
      inputGamut: file.input_gamut,
    }),
    ...(Object.hasOwn(file, 'input_transfer') && {
      inputTransfer: file.input_transfer,
    }),
    ...(Object.hasOwn(file, 'input_range') && {
      inputRange: file.input_range,
    }),
    ...(Object.hasOwn(file, 'output_gamut') && {
      outputGamut: file.output_gamut,
    }),
    ...(Object.hasOwn(file, 'output_transfer') && {
      outputTransfer: file.output_transfer,
    }),
    ...(Object.hasOwn(file, 'output_range') && {
      outputRange: file.output_range,
    }),
  }
}

/** A stored contract as a contract file, naming its input profile when it has one. */
export function storedContractFile(
  contract: StoredLUTContractSelection,
): ContractFile {
  return ContractFileSchema.parse({
    role: contract.role,
    ...(contract.inputProfile ? { input_profile: contract.inputProfile } : {}),
    input_gamut: contract.inputGamut,
    input_transfer: contract.inputTransfer,
    input_range: contract.inputRange,
    ...(contract.outputGamut ? { output_gamut: contract.outputGamut } : {}),
    ...(contract.outputTransfer
      ? { output_transfer: contract.outputTransfer }
      : {}),
    ...(contract.outputRange ? { output_range: contract.outputRange } : {}),
  })
}

/** A look's effective contract as the contract file that restates it in full. */
export function lookContractFile({
  role,
  input,
  output,
}: LookContract): ContractFile {
  return ContractFileSchema.parse({
    role,
    input_gamut: input.gamut,
    input_transfer: input.transfer,
    input_range: input.range,
    output_gamut: output.gamut,
    output_transfer: output.transfer,
    output_range: output.range,
  })
}
