import type {
  FidelityGateKey,
  FidelityVerdict,
} from '@lumaforge/look-compiler/verdict'

import type { MessageKey } from '~/lib/i18n'
import { SUPPORTED_RAW_EXTENSIONS } from '~/lib/raw/decoder'
import type {
  MODEL_COPY,
  PageCompileTarget,
} from '~/modules/raw-processor/services/look/compile-facts'

import { repository } from '../../../package.json'
import renders from './assets/landing-renders.json'
import withLookSrc from './assets/reference-with.jpg'
import withoutLookSrc from './assets/reference-without.jpg'

export const SOURCE_URL = repository.url
export const APP_ICON_SRC = '/favicon.png'
export const LAB_SRC = '/landing-lab.webp'
export const LAB_MOBILE_SRC = '/landing-lab-mobile.webp'
export const LAB_MOBILE_MEDIA = '(max-width: 640px)'

/** The browser session the lab screenshot was captured from. */
export const LAB_SESSION = {
  browser: 'Chromium',
  width: 1440,
  height: 900,
} as const

/** What a compile of the landing look made for one target, and what verifying it found. */
export interface CompiledTarget {
  readonly id: PageCompileTarget
  readonly filename: string
  readonly verdict: FidelityVerdict
  /** The pipeline's overall CIEDE2000 median and 95th percentile, to two places. */
  readonly p50: number
  readonly p95: number
  readonly model: keyof typeof MODEL_COPY
  /** What kept an approximate file from close. */
  readonly shortfalls: readonly {
    readonly gate: FidelityGateKey
    readonly value: number
    readonly limit: number
  }[]
  readonly reproduction: 'match' | 'borderline'
}

/**
 * The landing look and what the engine computed for it, written by
 * `scripts/landing/derive-landing-renders.mjs`: its recipe, the reference
 * frame `/raw` draws looks on rendered without and with it, its identity
 * and contract, and each compile target's verdict, statistics and
 * reproduction. `content.test.ts` holds the JSON to these types.
 */
export const LANDING_LOOK = {
  ...renders.look,
  recipeSrc: new URL('./assets/ember-split.json', import.meta.url).href,
} as const
export const REFERENCE_FRAME = renders.frame
export const REFERENCE_RENDERS = {
  without: withoutLookSrc,
  with: withLookSrc,
} as const
export const COMPILED_TARGETS = renders.targets as readonly CompiledTarget[]

export const REPRODUCTION_COPY = {
  match: 'landing.verify.match',
  borderline: 'landing.verify.borderline',
} as const satisfies Record<CompiledTarget['reproduction'], MessageKey>

export const HERO_TITLE_PHRASES = [
  'landing.heroTitlePhrase.0',
  'landing.heroTitlePhrase.1',
] as const

/** The four verbs, in the order a look meets them. */
export const VERBS = [
  ['ingest', 'landing.verb.ingest.name', 'landing.verb.ingest.text'],
  ['apply', 'landing.verb.apply.name', 'landing.verb.apply.text'],
  ['compile', 'landing.verb.compile.name', 'landing.verb.compile.text'],
  ['verify', 'landing.verb.verify.name', 'landing.verb.verify.text'],
] as const satisfies ReadonlyArray<readonly [string, MessageKey, MessageKey]>
export type Verb = (typeof VERBS)[number][0]

export type PipelineRole = 'stage' | 'look' | 'output'

/** What Apply runs, in order: each step a transform of the export graph. */
export const PIPELINE_STEPS = [
  ['landing.contract.0', 'stage'],
  ['landing.contract.1', 'stage'],
  ['landing.contract.2', 'stage'],
  ['landing.contract.3', 'look'],
  ['landing.contract.4', 'look'],
  ['landing.contract.5', 'look'],
  ['landing.contract.6', 'output'],
] as const satisfies ReadonlyArray<readonly [MessageKey, PipelineRole]>

export const GUARANTEES = [
  ['landing.trust.0.title', 'landing.trust.0.text'],
  ['landing.trust.1.title', 'landing.trust.1.text'],
  ['landing.trust.2.title', 'landing.trust.2.text'],
] as const

/**
 * Extensions named in `landing.formats`. The sentence lists these nine and
 * derives the "and N more" count from the decoder's real support set, so the
 * landing cannot advertise formats the lab does not open.
 */
export const HEADLINE_FORMATS = [
  'arw',
  'nef',
  'cr3',
  'cr2',
  'raf',
  'rw2',
  'orf',
  'dng',
  'pef',
] as const

export function countMoreFormats() {
  return SUPPORTED_RAW_EXTENSIONS.size - HEADLINE_FORMATS.length
}

export function formatStepIndex(index: number) {
  return String(index + 1).padStart(2, '0')
}
