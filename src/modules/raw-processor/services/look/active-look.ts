import type {
  LUTColorProfile,
  LUTContractResolution,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import { resolveLookRenditions } from '@lumaforge/luma-color-runtime'
import type { LookSource } from '@lumaforge/render-engine/manifest'
import {
  fileLookSource,
  IdentifiedLook,
  lookSourceSha256,
} from '@lumaforge/render-engine/manifest'

import type { MessageKey } from '~/lib/i18n'
import type {
  IngestRequest,
  IngestResult,
  SourceLook,
} from '~/lib/looks/look-engine'

import type { ActiveLook } from '../../model/active-look'

type Unconfirmed = Extract<IngestResult, { kind: 'unconfirmed' }>

/**
 * The active look a resolved source stands for. The page draws and exports
 * its own copy of the look, made once here.
 */
export function activeLookFromSource(
  resolved: SourceLook,
  request: IngestRequest,
  origin: ActiveLook['origin'],
  library: LibraryHold | null,
): ActiveLook {
  const { record } = resolved
  return {
    origin,
    request,
    format: resolved.format,
    title: record.title,
    size: resolved.look.operator.size,
    source: record.provenance.source,
    declared: resolved.declared,
    libraryId: library?.lookSha256 ?? null,
    keptSource: library?.sourceSha256 ?? null,
    state: {
      kind: 'look',
      look: new IdentifiedLook(resolved.look),
      record,
      contract: resolved.contract,
    },
  }
}

/**
 * A source waiting for a contract: none is declared, or the look rules
 * refuse the one it declares.
 */
export function activeLookFromInspection(
  { inspection, refusal }: Unconfirmed,
  request: IngestRequest,
  origin: ActiveLook['origin'],
): ActiveLook {
  return {
    origin,
    request,
    format: inspection.format,
    // A catalog look is named by its entry, as when it resolves.
    title:
      request.source?.kind === 'catalog' ? request.filename : inspection.title,
    size: inspection.size,
    source:
      request.source ??
      fileLookSource(inspection.filename, inspection.sha256, inspection.format),
    declared: inspection.resolution,
    libraryId: null,
    keptSource: null,
    state: refusal.contract
      ? { kind: 'refused', contract: refusal.contract, refusal }
      : { kind: 'unconfirmed' },
  }
}

/** The look the photo draws: the active look's owned copy while its contract resolves. */
export function confirmedLookOf(
  active: ActiveLook | null,
): IdentifiedLook | null {
  return active?.state.kind === 'look' ? active.state.look : null
}

/** What a contract editor shows for the active look and offers to change. */
export interface LookContractState {
  /** The source's digest: an editor restarts for another source. */
  readonly sourceKey: string
  /** The contract in force, whether the look rules resolve it or refuse it. */
  readonly contract: StoredLUTContractSelection | null
  /** The source's own resolution, shown while no contract is in force. */
  readonly declared: LUTContractResolution
  /** The contracts the source suggests, still offered after a choice. */
  readonly suggestions: readonly LUTColorProfile[]
  /** The format fixes the whole contract, so no other can be chosen. */
  readonly fixed: boolean
}

/**
 * A Camera Raw profile states its own table space and a recipe maps display
 * sRGB to itself, so neither takes another contract. A LUMIX V-Log cube
 * fixes only its input: its output is still the user's to choose.
 */
function fixesContract(format: ActiveLook['format']): boolean {
  return format === 'adobe-xmp' || format === 'recipe'
}

export function lookContractState(active: ActiveLook): LookContractState {
  const { declared, state } = active
  return {
    sourceKey: lookSourceSha256(active.source),
    contract: state.kind === 'unconfirmed' ? null : state.contract,
    declared,
    suggestions:
      declared.kind === 'recommended' || declared.kind === 'unsupported-output'
        ? declared.recommendations
        : [],
    fixed: fixesContract(active.format),
  }
}

/** Where the active look stands against the library. */
export type LookStanding =
  /** The library holds it as it stands. */
  | 'kept'
  /** The library holds no look it stands for. */
  | 'candidate'
  /** A library look under a contract the library does not hold. */
  | 'changed'

/** The words each surface says where the active look stands in. */
export const LOOK_STANDING_COPY = {
  kept: 'raw.look.standing.kept',
  candidate: 'raw.look.standing.candidate',
  changed: 'raw.look.standing.changed',
} as const satisfies Record<LookStanding, MessageKey>

/** What the look page shows of the active look and offers to do with it. */
export interface LookPageState {
  readonly title: string
  readonly standing: LookStanding
  /** The library look it stands for, which Export, Remove and Keep act on. */
  readonly libraryId: string | null
  readonly format: ActiveLook['format']
  readonly source: LookSource
  /** The look's identity, once its contract resolves. */
  readonly lookSha256: string | null
  /** Whether the look carries an HDR rendition; null until it resolves. */
  readonly hdrRendition: boolean | null
}

/** What the library holds that an active look stands for: a look, from a source. */
export interface LibraryHold {
  readonly lookSha256: string
  readonly sourceSha256: string | null
}

/** The library hold an active look carries, for a trial that stands for the same one. */
export function libraryHoldOf(look: ActiveLook): LibraryHold | null {
  return look.libraryId
    ? { lookSha256: look.libraryId, sourceSha256: look.keptSource }
    : null
}

/** Whether the library holds the active look as it stands: its look, from its source. */
export function isKept(look: ActiveLook): boolean {
  return (
    look.state.kind === 'look' &&
    look.libraryId === look.state.record.look_sha256 &&
    look.keptSource === lookSourceSha256(look.source)
  )
}

export function lookPageState(active: ActiveLook): LookPageState {
  const resolved = active.state.kind === 'look' ? active.state : null
  const lookSha256 = resolved?.record.look_sha256 ?? null
  return {
    title: active.title,
    standing:
      active.libraryId === null
        ? 'candidate'
        : isKept(active)
          ? 'kept'
          : 'changed',
    libraryId: active.libraryId,
    format: active.format,
    source: active.source,
    lookSha256,
    hdrRendition: resolved
      ? resolveLookRenditions(resolved.look).hdr !== 'none'
      : null,
  }
}

/**
 * Whether Keep can store the active look now: its contract resolves, the
 * library does not hold it as it stands, and the library is open to write.
 */
export function canKeepLook(
  page: LookPageState | null,
  libraryOpen: boolean,
): boolean {
  return (
    libraryOpen &&
    page !== null &&
    page.standing !== 'kept' &&
    page.lookSha256 !== null
  )
}
