import type { IngestRefusal } from '@lumaforge/look-compiler'
import type {
  ColorGraphIntent,
  LUTColorProfile,
} from '@lumaforge/luma-color-runtime'
import {
  getLUTColorProfile,
  toLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import type { LookSource } from '@lumaforge/render-engine/manifest'
import { sourceContentIdFromBytes } from '@lumaforge/render-engine/manifest'

import type { LookAccess } from '~/lib/looks/look-access'
import type { IngestRequest, IngestResult } from '~/lib/looks/look-engine'
import type { AddOutcome } from '~/lib/looks/look-library'
import { getStoredLUTContractSelection } from '~/lib/lut/profile-resolution'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'
import type { OnlineProfileFetchProgress } from '~/lib/profiles/fetch'
import {
  createBrowserOnlineProfileCache,
  fetchCachedBytesWithLimit,
  fetchVerifiedCubeAsset,
} from '~/lib/profiles/fetch'

import type { ActiveLook } from '../../model/active-look'
import { isAbortError } from '../ingest/workflow-status'
import { activeLookFromInspection, activeLookFromSource } from './active-look'
import { DEFAULT_LOOK_INTENSITY } from './look-strength'

const MAX_ONLINE_CUBE_BYTES = 64 * 1024 * 1024
const onlineProfileCache = createBrowserOnlineProfileCache()

/**
 * How a look load attempt ended. Callers must branch on this instead of
 * assuming a resolved promise means success: failures are reported (a
 * notification) inside the orchestrator and intentionally not rethrown.
 */
export type LookLoadOutcome = 'loaded' | 'failed' | 'aborted'

/**
 * What a look load or contract choice tells the user. A load reports at most
 * one, after it applies, and none once it went stale; how and when it is
 * shown belongs to the caller.
 */
export type LookNotification =
  | { kind: 'loaded'; title: string; gridSize: number }
  /** The file is not a look source this build reads. */
  | { kind: 'unsupported-format' }
  /**
   * Read, download, parse or validation failure. The message is the
   * reader's own detail, shown as given; null when it gave none.
   */
  | { kind: 'load-failed'; message: string | null }
  /** A catalog contract that does not apply to the look it came with. */
  | { kind: 'unsupported-contract' }
  /** A contract was chosen while no look is active. */
  | { kind: 'no-lut' }
  /** The chosen profile does not resolve to a complete contract. */
  | { kind: 'incomplete-contract'; profileId: string }

export interface LookLoadContext {
  /**
   * The store, read when called, so a load, choice or clear written in the
   * same tick is what the next one sees.
   */
  store: {
    getActiveLook: () => ActiveLook | null
    setActiveLook: (look: ActiveLook | null) => void
    setColorIntent: (
      value: ColorGraphIntent | ((prev: ColorGraphIntent) => ColorGraphIntent),
    ) => void
  }
  looks: LookAccess
  /** Counts contract choices, so only the newest one lands. */
  choices: { current: number }
  services: {
    notify: (notification: LookNotification) => void
    invalidateExportGraph: () => void
    /**
     * False while an export runs or holds the preview released: a look
     * landing then would cancel that export or discard its JPEG.
     */
    canApplyLoadedLut: () => boolean
  }
}

type Unconfirmed = Extract<IngestResult, { kind: 'unconfirmed' }>

function refusalNotification(refusal: IngestRefusal): LookNotification {
  return refusal.code === 'format-unsupported'
    ? { kind: 'unsupported-format' }
    : { kind: 'load-failed', message: refusal.message }
}

/** The library look an outcome leaves this source standing for. */
function libraryIdAfter(
  outcome: AddOutcome | IngestResult,
  previous: string | null,
): string | null {
  if (outcome.kind !== 'look' || !('status' in outcome)) return previous
  // Nothing was written: the look it replaced is still the library's.
  return outcome.status === 'quota-exceeded'
    ? previous
    : outcome.record.look_sha256
}

/**
 * A look from another source: it replaces the active one and starts at the
 * default strength.
 */
function applyNewLook(next: ActiveLook, ctx: LookLoadContext): void {
  ctx.services.invalidateExportGraph()
  ctx.store.setActiveLook(next)
  ctx.store.setColorIntent((prev) =>
    prev.intensity === DEFAULT_LOOK_INTENSITY
      ? prev
      : { ...prev, intensity: DEFAULT_LOOK_INTENSITY },
  )
  ctx.services.notify({
    kind: 'loaded',
    title: next.title,
    gridSize: next.size,
  })
}

/** The active look for a source that resolved, or that waits for a contract. */
function activeLookFor(
  outcome: Exclude<AddOutcome | IngestResult, { kind: 'refused' }>,
  request: IngestRequest,
  origin: ActiveLook['origin'],
  libraryId: string | null,
): ActiveLook {
  return outcome.kind === 'look'
    ? activeLookFromSource(outcome, request, origin, libraryId)
    : { ...activeLookFromInspection(outcome, request, origin), libraryId }
}

/** Browsers expose `arrayBuffer()`; older DOM shims (jsdom) only expose `text()`. */
async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer())
  }
  return new TextEncoder().encode(await file.text())
}

/**
 * A look file the user brings goes into the library. A source that needs a
 * contract is answered with the look the library holds from the same bytes,
 * or confirmed by the contract an earlier build stored for it, or waits as a
 * candidate. Without the library it is a candidate the library never sees.
 */
export async function loadLookFile(
  file: File,
  ctx: LookLoadContext,
  options?: { signal?: AbortSignal },
): Promise<LookLoadOutcome> {
  const mayApply = () =>
    !options?.signal?.aborted && ctx.services.canApplyLoadedLut()
  if (!mayApply()) return 'aborted'

  try {
    const bytes = await readFileBytes(file)
    if (!mayApply()) return 'aborted'
    const request: IngestRequest = { bytes, filename: file.name }
    const library = await ctx.looks.library()
    const answered = await ingestWithStoredChoice(request, (next) =>
      library ? library.add(next) : ctx.looks.engine.ingest(next),
    )
    if (!mayApply()) return 'aborted'
    const { outcome, applied } = answered
    if (outcome.kind === 'refused') {
      ctx.services.notify(refusalNotification(outcome.refusal))
      return 'failed'
    }
    applyNewLook(
      activeLookFor(outcome, applied, 'file', libraryIdAfter(outcome, null)),
      ctx,
    )
    return 'loaded'
  } catch (err) {
    // A load that went stale reports nothing, even if it also failed.
    if (isAbortError(err) || !mayApply()) return 'aborted'
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return 'failed'
  }
}

/**
 * The contract an earlier build stored for a cube that needs one. A
 * malformed declaration, or a declared contract the look rules refuse, is
 * the user's to settle.
 */
function storedContractChoice(outcome: Unconfirmed) {
  const { resolution } = outcome.inspection
  if (
    !outcome.contractChoiceKey ||
    outcome.refusal.contract ||
    (resolution.kind === 'unknown' && resolution.issues?.length)
  )
    return undefined
  return getStoredLUTContractSelection(outcome.contractChoiceKey)
}

/**
 * Ingest a source, confirming a cube that needs a contract with the choice
 * an earlier build stored for it, wherever the cube came from. A stored
 * choice the look rules now refuse leaves the source waiting.
 */
async function ingestWithStoredChoice<
  Outcome extends AddOutcome | IngestResult,
>(
  request: IngestRequest,
  ingest: (next: IngestRequest) => Promise<Outcome>,
): Promise<{ outcome: Outcome; applied: IngestRequest }> {
  const outcome = await ingest(request)
  if (outcome.kind !== 'unconfirmed') return { outcome, applied: request }
  const stored = storedContractChoice(outcome as Unconfirmed)
  if (!stored) return { outcome, applied: request }
  const confirmed = { ...request, contract: stored }
  const resolved = await ingest(confirmed)
  return resolved.kind === 'look'
    ? { outcome: resolved, applied: confirmed }
    : { outcome, applied: request }
}

/**
 * An online entry is a candidate under trial, never stored: a catalog entry
 * resolves under its catalog's contract, and a direct `.cube` URL under the
 * contract an earlier build stored for its bytes, or waits for one.
 */
export async function loadOnlineLook(
  entry: ResolvedOnlineLUTEntry,
  options:
    | { signal?: AbortSignal; onProgress?: OnlineProfileFetchProgress }
    | undefined,
  ctx: LookLoadContext,
): Promise<LookLoadOutcome> {
  const mayApply = () =>
    !options?.signal?.aborted && ctx.services.canApplyLoadedLut()
  try {
    if (options?.signal?.aborted) return 'aborted'

    // A catalog asset comes back with the hash it was verified against;
    // direct URLs declare none, and the engine hashes their bytes.
    const download = {
      signal: options?.signal,
      maxBytes: MAX_ONLINE_CUBE_BYTES,
      cache: onlineProfileCache,
      onProgress: options?.onProgress,
    }
    let request: IngestRequest
    if (entry.sourceType === 'catalog-entry') {
      const verified = await fetchVerifiedCubeAsset(entry.cube, download)
      const source: LookSource = {
        kind: 'catalog',
        catalog_url: entry.catalogUrl,
        entry_url: entry.sourceUrl,
        entry_id: entry.id,
        entry_version: entry.version,
        license: entry.license,
        asset_sha256:
          verified.sha256 ??
          (await sourceContentIdFromBytes(verified.bytes)).sha256,
      }
      // The entry's title names the look when the cube declares none.
      request = {
        bytes: verified.bytes,
        filename: entry.title,
        format: 'cube',
        contract: entry.trustedContract,
        source,
      }
    } else {
      const bytes = await fetchCachedBytesWithLimit(entry.cube.url, download)
      request = {
        bytes,
        filename: new URL(entry.cube.url).pathname.split('/').at(-1)!,
      }
    }
    if (!mayApply()) return 'aborted'

    // A direct `.cube` URL declares no contract; one an earlier build stored
    // for its bytes confirms it, as for a file.
    const { outcome, applied } = await ingestWithStoredChoice(request, (next) =>
      ctx.looks.engine.ingest(next),
    )
    if (!mayApply()) return 'aborted'
    if (outcome.kind === 'refused') {
      ctx.services.notify(
        outcome.refusal.code === 'contract-invalid' ||
          outcome.refusal.code === 'contract-conflict'
          ? { kind: 'unsupported-contract' }
          : refusalNotification(outcome.refusal),
      )
      return 'failed'
    }
    applyNewLook(activeLookFor(outcome, applied, 'online', null), ctx)
    return 'loaded'
  } catch (err) {
    // A download whose look went stale reports nothing.
    if (isAbortError(err) || !mayApply()) return 'aborted'
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return 'failed'
  }
}

/**
 * Choose the active look's contract. On a file look the choice confirms it:
 * the library stores the look under it, replacing the one it held. On an
 * online entry it is a trial, never stored. A contract the look rules refuse
 * is shown with its reason and leaves the library as it was. The look keeps
 * its strength; only the newest choice for the look still active lands, and
 * none while an export runs or holds the preview.
 */
export async function chooseLookContract(
  profile: LUTColorProfile | string,
  ctx: LookLoadContext,
): Promise<void> {
  const active = ctx.store.getActiveLook()
  if (!active) {
    ctx.services.notify({ kind: 'no-lut' })
    return
  }
  const profileId = typeof profile === 'string' ? profile : profile.id
  const chosen =
    typeof profile === 'string' ? getLUTColorProfile(profile) : profile
  if (!chosen) {
    ctx.services.notify({ kind: 'incomplete-contract', profileId })
    return
  }

  const choice = ++ctx.choices.current
  const request: IngestRequest = {
    ...active.request,
    contract: toLUTContractSelection(chosen),
  }
  // A choice lands only while it is the newest for the look still active,
  // and, as a load, never under an export that runs or holds the preview.
  const lands = () =>
    choice === ctx.choices.current &&
    ctx.store.getActiveLook()?.request.bytes === active.request.bytes &&
    ctx.services.canApplyLoadedLut()
  let outcome: AddOutcome | IngestResult
  try {
    if (active.origin === 'file') {
      const library = await ctx.looks.library()
      outcome = !library
        ? await ctx.looks.engine.ingest(request)
        : active.libraryId
          ? await library.replace(active.libraryId, request)
          : await library.add(request)
    } else {
      outcome = await ctx.looks.engine.ingest(request)
    }
  } catch (err) {
    // The worker or the library failed under the choice.
    if (lands())
      ctx.services.notify({
        kind: 'load-failed',
        message: err instanceof Error ? err.message : null,
      })
    return
  }

  const current = ctx.store.getActiveLook()
  if (!lands() || !current) return
  if (outcome.kind === 'refused') {
    ctx.services.notify({ kind: 'incomplete-contract', profileId })
    return
  }
  ctx.services.invalidateExportGraph()
  ctx.store.setActiveLook(
    activeLookFor(
      outcome,
      request,
      current.origin,
      libraryIdAfter(outcome, current.libraryId),
    ),
  )
}

/** Leave the photo without a look; strength returns to the default. */
export function clearActiveLook(ctx: LookLoadContext): void {
  const had = ctx.store.getActiveLook() !== null
  ctx.store.setActiveLook(null)
  ctx.store.setColorIntent((prev) =>
    prev.intensity === DEFAULT_LOOK_INTENSITY
      ? prev
      : { ...prev, intensity: DEFAULT_LOOK_INTENSITY },
  )
  if (had) ctx.services.invalidateExportGraph()
}
