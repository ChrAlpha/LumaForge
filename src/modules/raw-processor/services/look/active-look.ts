import type {
  LUTColorProfile,
  LUTContractResolution,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  fileLookSource,
  IdentifiedLook,
  lookSourceSha256,
} from '@lumaforge/render-engine/manifest'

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
  libraryId: string | null,
): ActiveLook {
  const { record } = resolved
  return {
    origin,
    request,
    format: resolved.format,
    // A catalog look is named by its entry, whose title its request carries
    // as the file name; a file look by its record.
    title:
      record.provenance.source.kind === 'catalog'
        ? request.filename
        : record.title,
    size: resolved.look.operator.size,
    source: record.provenance.source,
    declared: resolved.declared,
    libraryId,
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
    title: inspection.title,
    size: inspection.size,
    source:
      request.source ??
      fileLookSource(inspection.filename, inspection.sha256, inspection.format),
    declared: inspection.resolution,
    libraryId: null,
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
