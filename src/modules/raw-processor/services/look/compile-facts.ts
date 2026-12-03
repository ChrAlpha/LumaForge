import type {
  CompileTargetId,
  FidelityReproduction,
  FidelityVerdict,
  LookFidelityReport,
} from '@lumaforge/look-compiler'

import type { MessageKey } from '~/lib/i18n'

import type { CompileOrder, CompileOutcome } from './compile-look'
import type { VerifyOutcome } from './verify-look-file'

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

// The labels a target puts on the file itself: what the app that applies
// it needs, or does differently. The others describe the measurement.
const ARTIFACT_NOTE_COPY = new Map<string, MessageKey>([
  ['requires-camera-raw-18.7', 'raw.look.compile.note.cameraRaw187'],
  ['amount-differs-from-strength', 'raw.look.compile.note.amount'],
])

/** Something to know about a file before taking it. */
export interface CompileNote {
  readonly key: MessageKey
  readonly values?: Readonly<Record<string, number>>
}

/** What a report says: its verdict, how far, and how its model is known. */
export interface ReportFacts {
  readonly verdict: FidelityVerdict
  /** The pipeline's overall CIEDE2000 median and 95th percentile, to two places. */
  readonly p50: string | null
  readonly p95: string | null
  readonly model: MessageKey | null
}

export function reportFacts(report: LookFidelityReport): ReportFacts {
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

/** What a compile's report says before any download, and what to know about the file. */
export interface CompileReportFacts extends ReportFacts {
  readonly notes: readonly CompileNote[]
}

export function compileReportFacts(
  report: LookFidelityReport,
  order: CompileOrder,
): CompileReportFacts {
  const notes: CompileNote[] = []
  // A refused report makes no file to say anything about.
  if (report.verdict !== 'refused') {
    // A look whose own nodes fit the table keeps them, whichever grid was asked.
    const grid = report.target.options.grid
    if (
      typeof grid === 'number' &&
      order.options.grid !== undefined &&
      grid !== order.options.grid
    )
      notes.push({
        key: 'raw.look.compile.note.ownGrid',
        values: { size: grid },
      })
    for (const label of report.labels) {
      const key = ARTIFACT_NOTE_COPY.get(label)
      if (key) notes.push({ key })
    }
  }
  return { ...reportFacts(report), notes }
}

/** Why a compile made no file. */
export function compileRefusalCopy(
  outcome: Exclude<CompileOutcome, { kind: 'compiled' }>,
): MessageKey {
  if (outcome.kind === 'unavailable')
    return outcome.reason === 'library'
      ? 'raw.look.compile.needsLibrary'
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

export const VERIFY_STATUS_COPY: Record<
  FidelityReproduction['status'],
  { readonly label: MessageKey; readonly line: MessageKey }
> = {
  match: {
    label: 'raw.look.verify.status.match',
    line: 'raw.look.verify.line.match',
  },
  borderline: {
    label: 'raw.look.verify.status.borderline',
    line: 'raw.look.verify.line.borderline',
  },
  mismatch: {
    label: 'raw.look.verify.status.mismatch',
    line: 'raw.look.verify.line.mismatch',
  },
}

/** Why a verification measured nothing. */
export function verifyRefusalCopy(
  outcome: Exclude<VerifyOutcome, { kind: 'verified' }>,
): MessageKey {
  if (outcome.kind === 'unavailable')
    return outcome.reason === 'library'
      ? 'raw.look.compile.needsLibrary'
      : 'raw.look.compile.refused.missing'
  switch (outcome.reason) {
    case 'rebuild':
      return 'raw.look.compile.refused.rebuild'
    case 'unrecognized':
      return 'raw.look.verify.refused.unrecognized'
    case 'unreadable':
      return 'raw.look.verify.refused.unreadable'
    case 'unsupported-input':
      return 'raw.look.verify.refused.unsupported'
  }
}
