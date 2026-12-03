import type { IngestRefusal, LookFileFormat } from '@lumaforge/look-compiler'
import type {
  LUTContractResolution,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import type {
  IdentifiedLook,
  LookRecord,
  LookSource,
} from '@lumaforge/render-engine/manifest'

import type { IngestRequest } from '~/lib/looks/look-engine'

/** Where a look stands: resolved, refused under a complete contract, or waiting for one. */
export type ActiveLookState =
  | {
      readonly kind: 'look'
      /** The page's owned copy, which preview and export draw. */
      readonly look: IdentifiedLook
      readonly record: LookRecord
      /** The contract the look was resolved under. */
      readonly contract: StoredLUTContractSelection
    }
  | {
      /** A complete contract the look rules refuse; the table is still valid. */
      readonly kind: 'refused'
      readonly contract: StoredLUTContractSelection
      readonly refusal: IngestRefusal
    }
  | { readonly kind: 'unconfirmed' }

/**
 * The look the photo is shown and exported with: a look the library keeps,
 * or a candidate under trial. It belongs to the page, not to a photo, so a
 * new RAW, a reset and a return to `/raw` keep it.
 */
export interface ActiveLook {
  /** A file the user brought, or an online entry tried from a catalog or link. */
  readonly origin: 'file' | 'online'
  /** The source's bytes and what its reader declared, kept for contract choices. */
  readonly request: IngestRequest
  readonly format: LookFileFormat
  readonly title: string
  /** Grid points per axis. */
  readonly size: number
  /** The source a manifest records for the look. */
  readonly source: LookSource
  /** The source's own contract resolution; its recommendations stay on offer. */
  readonly declared: LUTContractResolution
  /** The library look this one stands for, which a contract choice replaces. */
  readonly libraryId: string | null
  /**
   * The source the library holds for `libraryId`. The look stands kept only
   * while that source is its own: a recipe renamed keeps its look and
   * changes its source.
   */
  readonly keptSource: string | null
  readonly state: ActiveLookState
}
