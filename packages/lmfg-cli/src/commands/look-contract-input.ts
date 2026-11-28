import type { Command } from 'commander'

import { LutContractInputSchema } from '../schemas/params'
import type { CommandContext } from './context'
import { readJsonInput } from './render-shared'

export type ContractOptions = { contract?: string; contractJson?: string }

export function withContract(command: Command) {
  return command
    .option('--contract <file>', 'contract JSON file (lmfg.contract.v1)')
    .option('--contract-json <json>', 'inline contract JSON (lmfg.contract.v1)')
}

export async function readContract(
  ctx: CommandContext,
  options: ContractOptions,
) {
  const value = await readJsonInput(
    ctx,
    'contract',
    { file: options.contract, json: options.contractJson },
    false,
  )
  return LutContractInputSchema.optional().parse(value)
}
