import type { Command } from 'commander'

import { LmfgError } from '../protocol/errors'
import {
  compileStoredLook,
  planLookCompilation,
  verifyCompiledLook,
} from '../services/look-compile'
import type { CommandHost } from './context'
import { runCommand } from './context'
import type { ContractOptions } from './look-contract-input'
import { readContract, withContract } from './look-contract-input'

/** `--target-option name=value`, each name at most once. */
function readTargetOptions(entries: readonly string[] = []) {
  const options: Record<string, string> = {}
  for (const entry of entries) {
    const split = entry.indexOf('=')
    const name = entry.slice(0, split)
    if (split < 1 || Object.hasOwn(options, name))
      throw new LmfgError('args.invalid', {
        message: `Expected one --target-option name=value per name, got "${entry}".`,
      })
    options[name] = entry.slice(split + 1)
  }
  return options
}

export function registerLookCompileCommands(group: Command, host: CommandHost) {
  withContract(group.command('compile'))
    .argument(
      '<look>',
      'look SHA-256, record path, Camera Raw XMP or recipe path, or CUBE path with a contract',
    )
    .requiredOption(
      '--target <id>',
      'compile target (panasonic-lumix-cube or adobe-rgbtable-xmp)',
    )
    .option(
      '--target-option <name=value>',
      'a target option, such as grid=64 for adobe-rgbtable-xmp; repeatable',
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option('--intensity <value>', 'look strength to bake, from 0 to 1')
    .option(
      '--accept-approximate',
      'allow writing a measured approximate artifact',
    )
    .option(
      '--out <directory>',
      'also deliver the artifact under its delivered name to this directory',
    )
    .description(
      'Compile a look for a camera or editor and measure the decoded artifact',
    )
    .action(async function (
      this: Command,
      look: string,
      options: ContractOptions & {
        target: string
        targetOption?: string[]
        intensity?: string
        acceptApproximate?: boolean
        out?: string
      },
    ) {
      const ctx = host.context(this)
      const input = async () => ({
        ...options,
        targetOptions: readTargetOptions(options.targetOption),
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
            const { record, targetOptions } = await planLookCompilation(request)
            return {
              look_sha256: record.look_sha256,
              target: request.target,
              target_options: targetOptions,
              intensity: request.intensity ?? 1,
              out: request.out ?? null,
            }
          },
        ),
      )
    })
  group
    .command('verify')
    .requiredOption(
      '--artifact <file>',
      'compiled artifact: a LUMIX CUBE or a Camera Raw Look XMP',
    )
    .option(
      '--format <format>',
      'cube artifact format (cube or lumix-cube); XMP takes none',
    )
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
