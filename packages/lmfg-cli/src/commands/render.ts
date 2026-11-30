import type { ResolvedLook } from '@lumaforge/look-compiler'
import type { RawRenderExposure } from '@lumaforge/luma-color-runtime'
import type { Command } from 'commander'

import { LmfgError } from '../protocol/errors'
import { assertTierAvailable } from '../runtime/capability'
import { loadSourceFile } from '../runtime/source-loader'
import {
  resolveCandidateWorkerScript,
  resolveRenderEnvironment,
} from '../runtime/versions'
import type { RenderParams } from '../schemas/params'
import type { NormalizedPlan } from '../schemas/plan'
import { expandSweepPlan, normalizeCandidatePlan } from '../schemas/plan'
import type {
  ExportResult,
  PreviewResult,
  ReplayResult,
} from '../schemas/results'
import { prepareCandidateExport } from '../services/candidate-export'
import {
  parseConcurrency,
  resolveConcurrency,
} from '../services/candidate-pool'
import { publishExport, requireHdrRendition } from '../services/export'
import { runIteration } from '../services/iteration'
import { resolveLookReference } from '../services/look-store'
import { requireVerifiedManifest } from '../services/manifest'
import { clampMaxPixels, publishPreview } from '../services/preview'
import { prepareReplay, replayKey, runReplay } from '../services/replay'
import { fileExists } from '../workspace/atomic-fs'
import { createIterationStore } from '../workspace/iteration-store'
import { workspacePaths } from '../workspace/paths'
import { createSessionStore } from '../workspace/session-store'
import type { CommandHost } from './context'
import { runCommand } from './context'
import {
  loadParams,
  openRenderSession,
  parsePositiveInteger,
  parseQualityPercent,
  readJsonInput,
  resolveParamsAndLook,
  withRuntime,
} from './render-shared'

type PreviewOptions = {
  params?: string
  maxPixels?: number
  quality: number
  paramsJson?: string
}

function registerPreview(render: Command, host: CommandHost): void {
  render
    .command('preview')
    .description(
      'Render one CPU preview for a params file and write it into the session',
    )
    .option(
      '--params <file>',
      'params JSON (lmfg.params.v2); defaults apply when omitted',
    )
    .option('--params-json <json>', 'inline params JSON (lmfg.params.v2)')
    .option(
      '--max-pixels <n>',
      'decode budget in pixels (quick ≤ 2.5 MP, bounded HQ up to 12 MP)',
      parsePositiveInteger,
    )
    .option('--quality <n>', 'JPEG quality 1-100', parseQualityPercent, 85)
    .action(async function (this: Command, options: PreviewOptions) {
      const ctx = host.context(this)
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.render.preview.v1', command: 'render.preview' },
          async (): Promise<PreviewResult> => {
            const { store, record, source, environment } =
              await openRenderSession(ctx)
            const { params, lut } = await resolveParamsAndLook(
              ctx,
              await loadParams(ctx, options),
            )
            return withRuntime(ctx, async (runtime) => {
              const result = await publishPreview({
                runtime,
                store,
                record,
                source,
                environment,
                params,
                lut,
                maxPixels: clampMaxPixels(options.maxPixels),
                quality: options.quality,
                signal: ctx.signal,
              })
              ctx.output.event({
                event: 'artifact.ready',
                role: 'preview',
                uri: result.output.uri,
              })
              return result
            })
          },
          async () => {
            const { record } = await openRenderSession(ctx)
            const { params, lut } = await resolveParamsAndLook(
              ctx,
              await loadParams(ctx, options),
            )
            return {
              session_id: record.id,
              params,
              look: lut
                ? {
                    look_sha256: lut.record.look_sha256,
                    source: lut.record.provenance.source,
                  }
                : null,
              max_pixels: clampMaxPixels(options.maxPixels),
              quality: options.quality,
            }
          },
        ),
      )
    })
}

type IterationOptions = {
  plan?: string
  planJson?: string
  maxPixels?: number
  quality: number
  contactSheet?: boolean
  sheetCols?: number
  tileWidth?: number
  concurrency: string
}

function registerIteration(
  render: Command,
  host: CommandHost,
  kind: 'candidate' | 'sweep',
): void {
  render
    .command(kind)
    .description(
      kind === 'candidate'
        ? 'Render an explicit list of candidates from a plan file'
        : 'Expand parameter axes into a candidate sweep and render it',
    )
    .option(
      '--plan <file>',
      kind === 'candidate'
        ? 'plan JSON (lmfg.plan.v1)'
        : 'sweep JSON (lmfg.sweep.v1)',
    )
    .option(
      '--plan-json <json>',
      kind === 'candidate'
        ? 'inline plan JSON (lmfg.plan.v1)'
        : 'inline sweep JSON (lmfg.sweep.v1)',
    )
    .option('--max-pixels <n>', 'decode budget in pixels', parsePositiveInteger)
    .option('--quality <n>', 'JPEG quality 1-100', parseQualityPercent, 85)
    .option('--contact-sheet', 'compose a contact sheet of every candidate')
    .option('--sheet-cols <n>', 'contact sheet columns', parsePositiveInteger)
    .option(
      '--tile-width <n>',
      'contact sheet tile width in pixels',
      parsePositiveInteger,
    )
    .option(
      '--concurrency <n|auto>',
      'worker threads for candidate rendering (auto keeps one core free, max 8)',
      'auto',
    )
    .action(async function (this: Command, options: IterationOptions) {
      const ctx = host.context(this)
      const loadPlan = async (): Promise<NormalizedPlan> => {
        const json = await readJsonInput(ctx, 'plan', {
          file: options.plan,
          json: options.planJson,
        })
        return kind === 'candidate'
          ? normalizeCandidatePlan(json)
          : expandSweepPlan(json)
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: `lmfg.render.${kind}.v1`, command: `render.${kind}` },
          async () => {
            const { store, record, source, environment } =
              await openRenderSession(ctx)
            const plan = await loadPlan()
            const sheetOptions = {
              ...(plan.contactSheet ?? {}),
              ...(options.sheetCols ? { cols: options.sheetCols } : {}),
              ...(options.tileWidth ? { tile_width: options.tileWidth } : {}),
            }
            return withRuntime(ctx, (runtime) =>
              runIteration({
                runtime,
                source,
                record,
                store,
                iterationStore: createIterationStore(
                  ctx.workspaceRoot,
                  record.id,
                ),
                environment,
                output: ctx.output,
                cwd: ctx.cwd,
                signal: ctx.signal,
                plan,
                options: {
                  maxPixels: clampMaxPixels(options.maxPixels),
                  quality: options.quality,
                  contactSheet: Boolean(
                    options.contactSheet || plan.contactSheet,
                  ),
                  sheetOptions,
                  concurrency: parseConcurrency(options.concurrency),
                },
              }),
            )
          },
          async () => {
            const { record } = await openRenderSession(ctx)
            const plan = await loadPlan()
            for (const candidate of plan.candidates) {
              await resolveLookReference(
                candidate.params.look,
                ctx.cwd,
                ctx.workspaceRoot,
              )
            }
            return {
              session_id: record.id,
              kind,
              candidate_count: plan.candidates.length,
              candidates: plan.candidates.map((c) => ({
                id: c.id,
                tag: c.tag,
              })),
              max_pixels: clampMaxPixels(options.maxPixels),
              quality: options.quality,
              concurrency: resolveCandidateWorkerScript()
                ? resolveConcurrency({
                    requested: parseConcurrency(options.concurrency),
                    candidates: plan.candidates.length,
                    memoryProfile: ctx.options.memoryProfile,
                  })
                : 1,
            }
          },
        ),
      )
    })
}

type ExportOptions = {
  iteration?: string
  candidate?: string
  params?: string
  quality: number
  output: string
  preferredRows?: number
  paramsJson?: string
  hdr?: boolean
}

type ExportInputs = Awaited<ReturnType<typeof openRenderSession>> & {
  params: RenderParams
  lut: ResolvedLook | null
  parent: string | null
  exposure: RawRenderExposure | null
  outputPath: string
}

function registerExport(render: Command, host: CommandHost): void {
  render
    .command('export')
    .description(
      'Full-resolution JPEG export; refuses to write anything it cannot prove reproducible',
    )
    .option('--iteration <id>', 'iteration containing --candidate')
    .option(
      '--candidate <id>',
      'candidate whose params, LUT, and exposure are exported (chains manifests)',
    )
    .option('--params <file>', 'params JSON when not exporting a candidate')
    .option('--params-json <json>', 'inline params JSON (lmfg.params.v2)')
    .option('--quality <n>', 'JPEG quality 1-100', parseQualityPercent, 92)
    .option('--output <name>', 'artifact base name under exports/', 'final')
    .option(
      '--preferred-rows <n>',
      'strip height in rows',
      parsePositiveInteger,
    )
    .option(
      '--hdr',
      'also write an ISO 21496-1 gain map to the HDR rendition (no LUT, a scene-creative LUT with a log output, or a LUT with a PQ or HLG output)',
    )
    .action(async function (this: Command, options: ExportOptions) {
      const ctx = host.context(this)
      const resolveInputs = async (): Promise<ExportInputs> => {
        if (options.candidate && !options.iteration) {
          throw new LmfgError('args.invalid', {
            message: '--candidate requires --iteration.',
          })
        }
        let session
        try {
          session = await openRenderSession(ctx)
        } catch (error) {
          if (error instanceof LmfgError && error.code === 'hash.mismatch') {
            throw new LmfgError('export.refused', {
              message: `Export refused: ${error.message}`,
              details: error.details,
              suggestedNextActions: error.suggestedNextActions,
            })
          }
          throw error
        }
        const { record, environment } = session
        let params: RenderParams
        let lut: ResolvedLook | null
        let parent: string | null = null
        let exposure: RawRenderExposure | null = null
        if (options.candidate && options.iteration) {
          const iterationStore = createIterationStore(
            ctx.workspaceRoot,
            record.id,
          )
          const paths = iterationStore.candidatePaths(
            options.iteration,
            options.candidate,
          )
          const { manifest } = await requireVerifiedManifest(
            paths.manifest,
            environment,
          )
          const plan = await prepareCandidateExport({
            manifest,
            source: session.source,
            candidateParamsPath: paths.params,
            workspaceRoot: ctx.workspaceRoot,
            cwd: ctx.cwd,
          })
          ;({ params, lut, exposure } = plan)
          parent = manifest.manifest_sha256
        } else {
          params = await loadParams(ctx, options)
          ;({ lut } = await resolveParamsAndLook(ctx, params))
        }
        const outputPath = workspacePaths.exportFile(
          ctx.workspaceRoot,
          record.id,
          options.output,
        )
        if ((await fileExists(outputPath)) && !ctx.options.yes) {
          throw new LmfgError('args.invalid', {
            message: `${outputPath} already exists; pass --yes to overwrite or --output <name>.`,
          })
        }
        return { ...session, params, lut, parent, exposure, outputPath }
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.render.export.v1', command: 'render.export' },
          async (): Promise<ExportResult> => {
            const {
              store,
              record,
              source,
              environment,
              params,
              lut,
              parent,
              exposure,
              outputPath,
            } = await resolveInputs()
            ctx.output.event({
              event: 'started',
              command: 'render.export',
              session_id: record.id,
            })
            return withRuntime(ctx, async (runtime) => {
              const result = await publishExport({
                runtime,
                store,
                record,
                source,
                environment,
                params,
                lut,
                exposure,
                quality: options.quality,
                hdr: options.hdr === true,
                name: options.output,
                outputPath,
                preferredRows: options.preferredRows,
                parentManifestSha256: parent,
                signal: ctx.signal,
                onProgress: (progress) =>
                  ctx.output.event({
                    event: 'export.progress',
                    completed_strips: progress.completedStrips,
                    total_strips: progress.totalStrips,
                    progress: progress.progress,
                  }),
              })
              ctx.output.event({
                event: 'artifact.ready',
                role: 'export',
                uri: result.output.uri,
                manifest_sha256: result.manifest_sha256,
              })
              return result
            })
          },
          async () => {
            const { record, params, lut, parent, outputPath } =
              await resolveInputs()
            if (options.hdr) requireHdrRendition(lut)
            return {
              session_id: record.id,
              params,
              look: lut
                ? {
                    look_sha256: lut.record.look_sha256,
                    source: lut.record.provenance.source,
                  }
                : null,
              parent_manifest_sha256: parent,
              output_path: outputPath,
              quality: options.quality,
              hdr_gain_map: options.hdr === true,
            }
          },
        ),
      )
    })
}

type ReplayOptions = {
  manifest: string
  source?: string
  lut?: string
  name?: string
}

const REPLAY_NAME_PATTERN = /^[A-Z0-9][\w.-]{0,63}$/i

/** Replay directories are basenames only; anything path-like is rejected. */
function requireReplayName(name: string): string {
  if (!REPLAY_NAME_PATTERN.test(name) || name === '.' || name === '..') {
    throw new LmfgError('args.invalid', {
      message: `--name must be a plain directory name (letters, digits, ".", "_", "-"), got ${JSON.stringify(name)}.`,
    })
  }
  return name
}

function registerReplay(render: Command, host: CommandHost): void {
  render
    .command('replay')
    .description(
      'Re-render a manifest from its recorded params and LUT contract and prove the output is reproduced',
    )
    .requiredOption('--manifest <file>', 'manifest JSON to replay')
    .option(
      '--source <raw>',
      'RAW file to replay against (defaults to the --session source)',
    )
    .option(
      '--lut <file>',
      'exact recorded look source (defaults to the workspace source cache or look store)',
    )
    .option(
      '--name <name>',
      'replay directory name (default: first 12 chars of the manifest sha256)',
    )
    .action(async function (this: Command, options: ReplayOptions) {
      const ctx = host.context(this)
      const resolveInputs = async () => {
        assertTierAvailable(ctx.options.tier)
        const environment = resolveRenderEnvironment(ctx.options.memoryProfile)
        const manifestPath = ctx.resolvePath(options.manifest)
        const { manifest } = await requireVerifiedManifest(
          manifestPath,
          environment,
        )
        let sessionId: string | null = null
        let source
        if (options.source) {
          source = await loadSourceFile(options.source, ctx.cwd)
        } else {
          const record = await createSessionStore(ctx.workspaceRoot).load(
            ctx.requireSession(),
          )
          sessionId = record.id
          source = await loadSourceFile(record.source.path, '/')
        }
        const plan = await prepareReplay({
          manifest,
          source,
          lutPath: options.lut ? ctx.resolvePath(options.lut) : undefined,
          workspaceRoot: ctx.workspaceRoot,
          cwd: ctx.cwd,
        })
        const key = options.name
          ? requireReplayName(options.name)
          : replayKey(manifest)
        const outputPath = workspacePaths.replayOutputFile(
          ctx.workspaceRoot,
          sessionId,
          key,
        )
        const manifestOutputPath = workspacePaths.replayManifestFile(
          ctx.workspaceRoot,
          sessionId,
          key,
        )
        if (
          ((await fileExists(outputPath)) ||
            (await fileExists(manifestOutputPath))) &&
          !ctx.options.yes
        ) {
          throw new LmfgError('args.invalid', {
            message: `${outputPath} already exists; pass --yes to overwrite or --name <name>.`,
          })
        }
        return {
          environment,
          manifestPath,
          manifest,
          sessionId,
          source,
          plan,
          outputPath,
          manifestOutputPath,
        }
      }
      host.setExitCode(
        await runCommand(
          ctx,
          { schema: 'lmfg.render.replay.v1', command: 'render.replay' },
          async (): Promise<ReplayResult> => {
            const inputs = await resolveInputs()
            ctx.output.event({
              event: 'started',
              command: 'render.replay',
              kind: inputs.manifest.kind,
              manifest_sha256: inputs.manifest.manifest_sha256,
            })
            return withRuntime(ctx, async (runtime) => {
              const result = await runReplay({
                runtime,
                plan: inputs.plan,
                source: inputs.source,
                environment: inputs.environment,
                manifestPath: inputs.manifestPath,
                sessionId: inputs.sessionId,
                outputPath: inputs.outputPath,
                manifestOutputPath: inputs.manifestOutputPath,
                signal: ctx.signal,
                onProgress: (progress) =>
                  ctx.output.event({
                    event: 'export.progress',
                    completed_strips: progress.completedStrips,
                    total_strips: progress.totalStrips,
                    progress: progress.progress,
                  }),
              })
              ctx.output.event({
                event: 'artifact.ready',
                role: 'replay',
                uri: result.output.uri,
                reproduced: result.reproduced,
              })
              return result
            })
          },
          async () => {
            const inputs = await resolveInputs()
            return {
              manifest_path: inputs.manifestPath,
              kind: inputs.manifest.kind,
              session_id: inputs.sessionId,
              fingerprint_match: inputs.plan.fingerprintMatch,
              skipped_look_sources: inputs.plan.skippedLookSources,
              output_path: inputs.outputPath,
            }
          },
        ),
      )
    })
}

export function registerRenderCommands(
  program: Command,
  host: CommandHost,
): void {
  const render = program
    .command('render')
    .description(
      'Render previews, candidates, sweeps, and full-resolution exports',
    )
  registerPreview(render, host)
  registerIteration(render, host, 'candidate')
  registerIteration(render, host, 'sweep')
  registerExport(render, host)
  registerReplay(render, host)
}
