import type { Command } from 'commander'

import {
  compileStoredLook,
  planLookCompilation,
  verifyCompiledLook,
} from '../services/look-compile'
import type { CommandHost } from './context'
import { runCommand } from './context'
import type { ContractOptions } from './look-contract-input'
import { readContract, withContract } from './look-contract-input'

export function registerLookCompileCommands(group: Command, host: CommandHost) {
  withContract(group.command('compile'))
    .argument(
      '<look>',
      'look SHA-256, record path, or CUBE path with a contract',
    )
    .requiredOption('--target <id>', 'compile target')
    .option('--intensity <value>', 'look strength to bake, from 0 to 1')
    .option(
      '--accept-approximate',
      'allow writing a measured approximate artifact',
    )
    .option(
      '--out <directory>',
      'also deliver the camera-named artifact to this directory',
    )
    .description('Compile a stored look and measure the decoded artifact')
    .action(async function (
      this: Command,
      look: string,
      options: ContractOptions & {
        target: string
        intensity?: string
        acceptApproximate?: boolean
        out?: string
      },
    ) {
      const ctx = host.context(this)
      const input = async () => ({
        ...options,
        contract: await readContract(ctx, options),
        look,
        root: ctx.workspaceRoot,
        cwd: ctx.cwd,
        signal: ctx.signal,
        intensity:
          options.intensity === undefined
            ? undefined
            : options.intensity.trim()
              ? Number(options.intensity)
              : Number.NaN,
      })
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.compile.v1', command: 'look.compile' },
          async () => {
            ctx.output.event({ event: 'progress', stage: 'compile' })
            const result = await compileStoredLook(await input())
            ctx.output.event({
              event: 'artifact.ready',
              role: 'compiled-look',
              uri: result.artifact.uri,
            })
            return result
          },
          async () => {
            const request = await input()
            const { record } = await planLookCompilation(request)
            return {
              look_sha256: record.look_sha256,
              target: request.target,
              intensity: request.intensity ?? 1,
              out: request.out ?? null,
            }
          },
        ),
      )
    })
  group
    .command('verify')
    .requiredOption('--artifact <file>', 'compiled LUMIX CUBE')
    .option('--format <format>', 'artifact format (cube or lumix-cube)')
    .option('--look <look>', 'reference look ID or record path')
    .option(
      '--report <file>',
      'one recorded report (defaults to all matching accepted reports)',
    )
    .description('Re-measure a compiled artifact against the reference look')
    .action(async function (
      this: Command,
      options: {
        artifact: string
        look?: string
        report?: string
        format?: string
      },
    ) {
      const ctx = host.context(this)
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.verify.v1', command: 'look.verify' },
          async () => {
            ctx.output.event({ event: 'progress', stage: 'verify' })
            return verifyCompiledLook({
              ...options,
              root: ctx.workspaceRoot,
              cwd: ctx.cwd,
            })
          },
        ),
      )
    })
}
