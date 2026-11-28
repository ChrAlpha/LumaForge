import { basename } from 'node:path'

import type { Command } from 'commander'

import { LutContractInputSchema } from '../schemas/params'
import {
  inspectLook,
  loadLookFile,
  parseLookBytes,
  resolveFileLook,
} from '../services/look'
import {
  expectedSourceSha256,
  fetchLookFile,
  isNetworkAllowed,
  planLookFetch,
} from '../services/look-fetch'
import { listLooks, showLook, storeLook } from '../services/look-store'
import { toFileUri, workspacePaths } from '../workspace/paths'
import type { CommandContext, CommandHost } from './context'
import { runCommand } from './context'
import { registerLookCompileCommands } from './look-compile'
import { readJsonInput } from './render-shared'

type ContractOptions = { contract?: string; contractJson?: string }

function withContract(command: Command) {
  return command
    .option('--contract <file>', 'contract JSON file (lmfg.contract.v1)')
    .option('--contract-json <json>', 'inline contract JSON (lmfg.contract.v1)')
}

async function readContract(ctx: CommandContext, options: ContractOptions) {
  const value = await readJsonInput(
    ctx,
    'contract',
    { file: options.contract, json: options.contractJson },
    false,
  )
  return LutContractInputSchema.optional().parse(value)
}

export function registerLookCommands(
  program: Command,
  host: CommandHost,
): void {
  const group = program
    .command('look')
    .description('Inspect, ingest, compile and verify photographic looks')
  registerLookCompileCommands(group, host)
  group
    .command('inspect')
    .argument('<file>', 'look source file')
    .option('--format <format>', 'source format (cube or lumix-cube)')
    .description(
      'Inspect a cube and report its contract candidates or confirmed look identity',
    )
    .action(async function (
      this: Command,
      file: string,
      options: { format?: string },
    ) {
      const ctx = host.context(this)
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.inspect.v1', command: 'look.inspect' },
          async () =>
            inspectLook(
              await loadLookFile(file, ctx.cwd, { format: options.format }),
            ),
        ),
      )
    })
  withContract(
    group
      .command('ingest')
      .argument('<file>', 'look source file')
      .option('--format <format>', 'source format (cube or lumix-cube)'),
  )
    .description('Store the look and its original source in the workspace')
    .action(async function (
      this: Command,
      file: string,
      options: ContractOptions & { format?: string },
    ) {
      const ctx = host.context(this)
      const prepare = async () => {
        const loaded = await loadLookFile(file, ctx.cwd, {
          format: options.format,
        })
        return {
          loaded,
          record: resolveFileLook(loaded, await readContract(ctx, options))
            .record,
        }
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.ingest.v1', command: 'look.ingest' },
          async () => {
            const { loaded, record } = await prepare()
            return storeLook(ctx.workspaceRoot, loaded, record)
          },
          async () => {
            const { record } = await prepare()
            return {
              look_sha256: record.look_sha256,
              record_path: workspacePaths.lookRecordFile(
                ctx.workspaceRoot,
                record.look_sha256,
              ),
            }
          },
        ),
      )
    })
  withContract(
    group
      .command('fetch')
      .requiredOption('--url <url>', 'https URL of a cube')
      .option('--format <format>', 'source format (cube or lumix-cube)')
      .requiredOption('--sha256 <hex>', 'expected source SHA-256')
      .option('--allow-network', 'permit outbound HTTP(S) for this command'),
  )
    .description('Fetch verified source bytes and ingest the look')
    .action(async function (
      this: Command,
      options: ContractOptions & {
        url: string
        sha256: string
        format?: string
        allowNetwork?: boolean
      },
    ) {
      const ctx = host.context(this)
      const request = () => {
        const expected = expectedSourceSha256(options.sha256)
        return {
          url: options.url,
          expectedSha256: expected,
          destination: workspacePaths.sourceCacheFile(
            ctx.workspaceRoot,
            expected,
          ),
          allowNetwork: isNetworkAllowed(options.allowNetwork),
          signal: ctx.signal,
        }
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.fetch.v1', command: 'look.fetch' },
          async () => {
            ctx.output.event({ event: 'progress', stage: 'fetch' })
            const { bytes, ...fetched } = await fetchLookFile(request())
            const name = basename(URL.parse(fetched.url)?.pathname ?? '')
            const filename = name.toLowerCase().endsWith('.cube')
              ? name
              : basename(fetched.path)
            const loaded = parseLookBytes(
              fetched.path,
              filename,
              bytes,
              fetched.sha256,
              options.format,
            )
            const { record } = resolveFileLook(
              loaded,
              await readContract(ctx, options),
            )
            const result = await storeLook(ctx.workspaceRoot, loaded, record)
            ctx.output.event({
              event: 'artifact.ready',
              role: 'look',
              uri: toFileUri(result.record_path),
              cached: fetched.cached,
            })
            return { ...fetched, ...result }
          },
          async () => {
            const input = request()
            const plan = await planLookFetch(input)
            await readContract(ctx, options)
            return {
              url: plan.url.toString(),
              sha256: plan.sha256,
              destination: input.destination,
              cached: plan.cached,
              network_allowed: input.allowNetwork,
            }
          },
        ),
      )
    })
  group
    .command('show')
    .argument('<look>', 'look SHA-256 or path to a look record')
    .description('Show a verified look record and its SDR and HDR renditions')
    .action(async function (this: Command, ref: string) {
      const ctx = host.context(this)
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.show.v1', command: 'look.show' },
          async () => showLook(ref, ctx.workspaceRoot, ctx.cwd),
        ),
      )
    })
  group
    .command('list')
    .description('List the looks in the workspace')
    .action(async function (this: Command) {
      const ctx = host.context(this)
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.list.v1', command: 'look.list' },
          async () => listLooks(ctx.workspaceRoot),
        ),
      )
    })
}
