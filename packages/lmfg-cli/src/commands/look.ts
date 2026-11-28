import { basename, extname } from 'node:path'

import type { Command } from 'commander'

import { LutContractInputSchema } from '../schemas/params'
import {
  inspectLook,
  loadLookFile,
  parseLookBytes,
  requireCubeFormat,
  resolveFileLook,
} from '../services/look'
import {
  expectedSourceSha256,
  fetchLookFile,
  isNetworkAllowed,
  parseLookUrl,
} from '../services/look-fetch'
import { listLooks, showLook, storeLook } from '../services/look-store'
import { fileExists } from '../workspace/atomic-fs'
import { toFileUri, workspacePaths } from '../workspace/paths'
import type { CommandContext, CommandHost } from './context'
import { runCommand } from './context'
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
    .description('Inspect, ingest and browse photographic looks')
  group
    .command('inspect')
    .argument('<file>', 'look source file')
    .option('--format <format>', 'source format (cube)')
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
      .option('--format <format>', 'source format (cube)'),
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
      .requiredOption('--sha256 <hex>', 'expected source SHA-256')
      .option('--allow-network', 'permit outbound HTTP(S) for this command'),
  )
    .description('Fetch verified source bytes and ingest the look')
    .action(async function (
      this: Command,
      options: ContractOptions & {
        url: string
        sha256: string
        allowNetwork?: boolean
      },
    ) {
      const ctx = host.context(this)
      const prepare = async () => {
        const url = parseLookUrl(options.url)
        const expected = expectedSourceSha256(options.sha256)
        const filename = extname(url.pathname)
          ? basename(url.pathname)
          : `${expected}.cube`
        requireCubeFormat(filename)
        return {
          url: url.href,
          filename,
          expected,
          destination: workspacePaths.sourceCacheFile(
            ctx.workspaceRoot,
            expected,
          ),
          allowNetwork: isNetworkAllowed(options.allowNetwork),
          contract: await readContract(ctx, options),
        }
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.look.fetch.v1', command: 'look.fetch' },
          async () => {
            const p = await prepare()
            ctx.output.event({ event: 'progress', stage: 'fetch' })
            const { bytes, ...fetched } = await fetchLookFile({
              url: p.url,
              expectedSha256: p.expected,
              destination: p.destination,
              allowNetwork: p.allowNetwork,
              signal: ctx.signal,
            })
            const loaded = parseLookBytes(
              fetched.path,
              p.filename,
              bytes,
              fetched.sha256,
            )
            const { record } = resolveFileLook(loaded, p.contract)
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
            const p = await prepare()
            return {
              url: p.url,
              sha256: p.expected,
              destination: p.destination,
              cached: await fileExists(p.destination),
              network_allowed: p.allowNetwork,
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
