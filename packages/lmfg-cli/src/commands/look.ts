import { basename } from 'node:path'

import type { Command } from 'commander'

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
  planLookFetch,
} from '../services/look-fetch'
import { listLooks, showLook, storeLook } from '../services/look-store'
import { toFileUri, workspacePaths } from '../workspace/paths'
import type { CommandHost } from './context'
import { runCommand } from './context'
import { registerLookCompileCommands } from './look-compile'
import type { ContractOptions } from './look-contract-input'
import { readContract, withContract } from './look-contract-input'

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
    .option(
      '--format <format>',
      'source format (cube, lumix-cube, adobe-xmp or recipe)',
    )
    .description(
      'Inspect a CUBE, Camera Raw Look XMP or lumaforge.recipe.v1 document and report its contract and look identity',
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
      .option(
        '--format <format>',
        'source format (cube, lumix-cube, adobe-xmp or recipe)',
      ),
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
            const loaded = await parseLookBytes(
              fetched.path,
              filename,
              bytes,
              fetched.sha256,
              requireCubeFormat(filename, options.format),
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
