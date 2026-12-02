import type {
  CompileTargetId,
  FidelityVerdict,
  LookFidelityReport,
} from '@lumaforge/look-compiler'

import type { MessageKey } from '~/lib/i18n'

import type { CompileOutcome } from './compile-look'

/**
 * The targets a page compiles for, in the order it offers them. The page's
 * main thread cannot read the compiler's registry, so this and the grids
 * below copy it; `compile-facts.test.ts` holds them to it.
 */
export const PAGE_COMPILE_TARGETS = [
  'panasonic-lumix-cube',
  'adobe-rgbtable-xmp',
] as const satisfies readonly CompileTargetId[]
export type PageCompileTarget = (typeof PAGE_COMPILE_TARGETS)[number]

export const COMPILE_TARGET_COPY: Record<PageCompileTarget, MessageKey> = {
  'panasonic-lumix-cube': 'raw.look.compile.target.lumix',
  'adobe-rgbtable-xmp': 'raw.look.compile.target.cameraRaw',
}

/** The Camera Raw table grids the target declares, its default first. */
export const CAMERA_RAW_GRIDS = [32, 64] as const
export type CameraRawGrid = (typeof CAMERA_RAW_GRIDS)[number]

/** The options a page compiles a target with. */
export function compileTargetOptions(
  target: PageCompileTarget,
  grid: CameraRawGrid,
): Readonly<Record<string, number>> {
  return target === 'adobe-rgbtable-xmp' ? { grid } : {}
}

export const COMPILE_VERDICT_COPY: Record<FidelityVerdict, MessageKey> = {
  exact: 'raw.look.compile.verdict.exact',
  close: 'raw.look.compile.verdict.close',
  approximate: 'raw.look.compile.verdict.approximate',
  refused: 'raw.look.compile.verdict.refused',
}

const MODEL_COPY: Record<
  NonNullable<LookFidelityReport['pipeline']>['model']['validation'],
  MessageKey
> = {
  spec: 'raw.look.compile.model.spec',
  measured: 'raw.look.compile.model.measured',
  unverified: 'raw.look.compile.model.unverified',
}

/** What a report says before any download: its verdict, how far, and how its model is known. */
export interface CompileReportFacts {
  readonly verdict: FidelityVerdict
  /** The pipeline's overall CIEDE2000 median and 95th percentile, to two places. */
  readonly p50: string | null
  readonly p95: string | null
  readonly model: MessageKey | null
}

export function compileReportFacts(
  report: LookFidelityReport,
): CompileReportFacts {
  const overall = report.pipeline?.overall
  return {
    verdict: report.verdict,
    p50: overall ? overall.p50.toFixed(2) : null,
    p95: overall ? overall.p95.toFixed(2) : null,
    model: report.pipeline
      ? MODEL_COPY[report.pipeline.model.validation]
      : null,
  }
}

/** Why a compile made no file. */
export function compileRefusalCopy(
  outcome: Exclude<CompileOutcome, { kind: 'compiled' }>,
): MessageKey {
  if (outcome.kind === 'unavailable')
    return outcome.reason === 'library'
      ? 'raw.look.compile.refused.library'
      : 'raw.look.compile.refused.missing'
  switch (outcome.reason) {
    case 'rebuild':
      return 'raw.look.compile.refused.rebuild'
    case 'invalid-look':
    case 'unsupported-input':
      return 'raw.look.compile.refused.unsupported'
    case 'fidelity':
      return 'raw.look.compile.refused.fidelity'
  }
}
