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
import {
  lookSourceSha256,
  sourceContentIdFromBytes,
} from '@lumaforge/render-engine/manifest'

import type { LookAccess } from '~/lib/looks/look-access'
import type { IngestRequest, IngestResult } from '~/lib/looks/look-engine'
import type {
  AddOutcome,
  LibraryEntry,
  LookExport,
} from '~/lib/looks/look-library'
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
import type { LibraryHold } from './active-look'
import {
  activeLookFromInspection,
  activeLookFromSource,
  isKept,
  libraryHoldOf,
} from './active-look'
import { DEFAULT_LOOK_INTENSITY } from './look-strength'
import type { RecipeDraft } from './recipe-draft'
import { recipeDraftOf, recipeRequest } from './recipe-draft'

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
  /**
   * The active look was kept in the library under its contract. A contract
   * kept over a library look that artifacts were compiled from leaves that
   * look in the library beside it.
   */
  | { kind: 'kept'; title: string; compiledLookStays: boolean }
  /**
   * Keep wrote nothing: the library already keeps this look from other
   * bytes, under the title given (null when its record names none).
   */
  | { kind: 'already-kept'; title: string | null }
  /** The browser holds no library this page can write. */
  | { kind: 'library-unavailable' }
  /** The browser's storage refused the look. */
  | { kind: 'quota-exceeded' }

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
  /**
   * Counts look requests (loads, contract choices, Keep, opening a library
   * look, Clear): each lands only while it is the newest, so a superseded
   * one neither applies nor keeps.
   */
  sequence: { current: number }
  services: {
    notify: (notification: LookNotification) => void
    invalidateExportGraph: () => void
    /**
     * False while an export runs or holds the preview released: a look
     * landing then would cancel that export or discard its JPEG.
     */
    canChangeLook: () => boolean
  }
}

type Unconfirmed = Extract<IngestResult, { kind: 'unconfirmed' }>

/** Whether a request is still the newest the page made: it lands only then. */
export type LookTurn = () => boolean

/** The next place in the page's request order. */
function takeTurn(ctx: LookLoadContext): LookTurn {
  const at = ++ctx.sequence.current
  return () => at === ctx.sequence.current
}

function refusalNotification(refusal: IngestRefusal): LookNotification {
  return refusal.code === 'format-unsupported'
    ? { kind: 'unsupported-format' }
    : { kind: 'load-failed', message: refusal.message }
}

/** What the library holds that an outcome leaves this source standing for. */
function libraryHoldAfter(
  outcome: AddOutcome | IngestResult,
  previous: LibraryHold | null,
): LibraryHold | null {
  if (outcome.kind !== 'look' || !('status' in outcome)) return previous
  // Nothing was written: the look it replaced is still the library's, and a
  // look the library keeps from other bytes is another record's.
  return outcome.status === 'quota-exceeded' ||
    outcome.status === 'different-source'
    ? previous
    : {
        lookSha256: outcome.record.look_sha256,
        sourceSha256: outcome.heldSourceSha256,
      }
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
  library: LibraryHold | null,
): ActiveLook {
  return outcome.kind === 'look'
    ? activeLookFromSource(outcome, request, origin, library)
    : {
        ...activeLookFromInspection(outcome, request, origin),
        libraryId: library?.lookSha256 ?? null,
        keptSource: library?.sourceSha256 ?? null,
      }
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
  const request = ++ctx.sequence.current
  const mayApply = () =>
    request === ctx.sequence.current &&
    !options?.signal?.aborted &&
    ctx.services.canChangeLook()
  if (!mayApply()) return 'aborted'

  try {
    const bytes = await readFileBytes(file)
    if (!mayApply()) return 'aborted'
    const ingest: IngestRequest = { bytes, filename: file.name }
    const library = await ctx.looks.library()
    const answered = await ingestWithStoredChoice(ingest, (next) =>
      library ? library.add(next) : ctx.looks.engine.ingest(next),
    )
    if (!mayApply()) return 'aborted'
    const { outcome, applied } = answered
    if (outcome.kind === 'refused') {
      ctx.services.notify(refusalNotification(outcome.refusal))
      return 'failed'
    }
    applyNewLook(
      activeLookFor(outcome, applied, 'file', libraryHoldAfter(outcome, null)),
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
  const sequence = ++ctx.sequence.current
  const mayApply = () =>
    sequence === ctx.sequence.current &&
    !options?.signal?.aborted &&
    ctx.services.canChangeLook()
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
 * Try another contract on the active look. A trial is drawn and exported as
 * a candidate and writes nothing: Keep stores it. A library look under a
 * trial keeps the library id Keep would replace; a catalog entry's trial is
 * the user's contract, not the catalog's. A contract the look rules refuse
 * is shown with its reason. The look keeps its strength. Resolves whether
 * the trial landed: only the newest request for the look still active lands,
 * and none while an export runs or holds the preview.
 */
export async function chooseLookContract(
  profile: LUTColorProfile | string,
  ctx: LookLoadContext,
): Promise<boolean> {
  const active = ctx.store.getActiveLook()
  if (!active) {
    ctx.services.notify({ kind: 'no-lut' })
    return false
  }
  const profileId = typeof profile === 'string' ? profile : profile.id
  const chosen =
    typeof profile === 'string' ? getLUTColorProfile(profile) : profile
  if (!chosen) {
    ctx.services.notify({ kind: 'incomplete-contract', profileId })
    return false
  }

  const sequence = ++ctx.sequence.current
  const request: IngestRequest = {
    ...active.request,
    contract: toLUTContractSelection(chosen),
    ...(active.request.source?.kind === 'catalog' && {
      contractFrom: 'user' as const,
    }),
  }
  const lands = () =>
    sequence === ctx.sequence.current &&
    ctx.store.getActiveLook()?.request.bytes === active.request.bytes &&
    ctx.services.canChangeLook()
  let outcome: IngestResult
  try {
    outcome = await ctx.looks.engine.ingest(request)
  } catch (err) {
    // The worker failed under the choice.
    if (lands())
      ctx.services.notify({
        kind: 'load-failed',
        message: err instanceof Error ? err.message : null,
      })
    return false
  }

  const current = ctx.store.getActiveLook()
  if (!lands() || !current) return false
  if (outcome.kind === 'refused') {
    ctx.services.notify({ kind: 'incomplete-contract', profileId })
    return false
  }
  ctx.services.invalidateExportGraph()
  ctx.store.setActiveLook(
    activeLookFor(outcome, request, current.origin, libraryHoldOf(current)),
  )
  return true
}

/**
 * Resolve a recipe the page authors as the active look: a trial that writes
 * nothing, as a contract choice is, and Keep stores it. A fresh recipe
 * replaces the active look at full strength, so its targets read as set; an
 * edit of the active recipe keeps its strength and the library look it
 * stands for, and lands only while that recipe is still the active look.
 * Only the newest request lands, and none while an export runs or holds the
 * preview; `turn` is a place the request took when the user made it.
 * Resolves whether it landed.
 */
export async function tryRecipe(
  draft: RecipeDraft,
  fresh: boolean,
  ctx: LookLoadContext,
  turn?: LookTurn,
): Promise<boolean> {
  const edited = fresh ? null : ctx.store.getActiveLook()
  if (!fresh && !recipeDraftOf(edited)) return false
  const newest = turn ?? takeTurn(ctx)
  const request = recipeRequest(draft)
  const lands = () =>
    newest() &&
    ctx.services.canChangeLook() &&
    (fresh ||
      ctx.store.getActiveLook()?.request.bytes === edited?.request.bytes)
  let outcome: IngestResult
  try {
    outcome = await ctx.looks.engine.ingest(request)
  } catch (err) {
    if (lands())
      ctx.services.notify({
        kind: 'load-failed',
        message: err instanceof Error ? err.message : null,
      })
    return false
  }
  if (!lands()) return false
  if (outcome.kind !== 'look') {
    ctx.services.notify(
      outcome.kind === 'refused'
        ? refusalNotification(outcome.refusal)
        : { kind: 'load-failed', message: null },
    )
    return false
  }
  ctx.services.invalidateExportGraph()
  ctx.store.setActiveLook(
    activeLookFromSource(
      outcome,
      request,
      'file',
      edited ? libraryHoldOf(edited) : null,
    ),
  )
  if (fresh)
    ctx.store.setColorIntent((prev) =>
      prev.intensity === 1 ? prev : { ...prev, intensity: 1 },
    )
  return true
}

/**
 * Keep the active look in the library as it stands: a candidate is added, a
 * library look whose source or contract changed replaces the one it was
 * opened as, in one transaction, unless artifacts were compiled from that
 * one. Keep never writes over or merges into another record: when the
 * library already keeps the look under a record the page does not stand
 * for, nothing is written or removed and the page stays as it was. Keep is the user's write: it stores even when a
 * newer request lands on the page first, and the page follows the library
 * through `reconcileActiveLook` when its listing changes. Only the newest
 * request marks the page's look kept; `turn` is a place Keep took when the
 * user asked for it.
 */
export async function keepActiveLook(
  ctx: LookLoadContext,
  turn?: LookTurn,
): Promise<boolean> {
  const active = ctx.store.getActiveLook()
  if (!active || active.state.kind !== 'look' || isKept(active)) return false
  const newest = turn ?? takeTurn(ctx)
  const kept = active.state.record.look_sha256
  try {
    const library = await ctx.looks.library()
    if (!library) {
      ctx.services.notify({ kind: 'library-unavailable' })
      return false
    }
    const outcome = active.libraryId
      ? await library.replace(active.libraryId, active.request)
      : await library.add(active.request)
    if (outcome.kind !== 'look') {
      ctx.services.notify(
        outcome.kind === 'refused'
          ? refusalNotification(outcome.refusal)
          : { kind: 'load-failed', message: null },
      )
      return false
    }
    if (outcome.status === 'quota-exceeded') {
      ctx.services.notify({ kind: 'quota-exceeded' })
      return false
    }
    // The library keeps this look under another record (from other bytes,
    // or from these under a record the page does not stand for): Keep
    // changes neither.
    if (
      outcome.status === 'different-source' ||
      (outcome.status !== 'stored' &&
        active.libraryId !== null &&
        active.libraryId !== kept)
    ) {
      const held = (await library.list()).find(
        (entry) => entry.lookSha256 === kept,
      )
      ctx.services.notify({ kind: 'already-kept', title: held?.title ?? null })
      return false
    }
    const current = ctx.store.getActiveLook()
    if (
      !newest() ||
      current?.state.kind !== 'look' ||
      current.state.record.look_sha256 !== kept
    )
      return false
    ctx.store.setActiveLook({
      ...current,
      libraryId: outcome.record.look_sha256,
      keptSource: outcome.heldSourceSha256,
    })
    ctx.services.notify({
      kind: 'kept',
      title: current.title,
      compiledLookStays: outcome.replaced === 'compiled',
    })
    return true
  } catch (err) {
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return false
  }
}

/**
 * Open a look the library keeps and make it the active look, with the source
 * bytes it was rebuilt from so its contract can change and its source can be
 * exported again.
 */
export async function openLibraryLook(
  lookSha256: string,
  ctx: LookLoadContext,
): Promise<LookLoadOutcome> {
  const sequence = ++ctx.sequence.current
  const mayApply = () =>
    sequence === ctx.sequence.current && ctx.services.canChangeLook()
  if (!mayApply()) return 'aborted'
  try {
    // The look already on the page as kept stays as it is, strength
    // included.
    const active = ctx.store.getActiveLook()
    if (active?.libraryId === lookSha256 && isKept(active)) return 'loaded'
    const library = await ctx.looks.library()
    if (!library) {
      ctx.services.notify({ kind: 'library-unavailable' })
      return 'failed'
    }
    const opened = await library.open(lookSha256)
    if (!mayApply()) return 'aborted'
    if (opened.kind !== 'look') {
      ctx.services.notify(
        opened.kind === 'refused'
          ? refusalNotification(opened.refusal)
          : { kind: 'load-failed', message: null },
      )
      return 'failed'
    }
    const { source, contract_source: contractSource } = opened.record.provenance
    // The request states the contract as the record says it was chosen, so
    // keeping the look again (after a Remove) records the same provenance.
    const request: IngestRequest = {
      bytes: opened.source.bytes,
      filename: opened.source.filename,
      format: opened.source.format,
      ...(contractSource !== 'file-metadata' && { contract: opened.contract }),
      ...(source.kind === 'catalog' && {
        source,
        contractFrom: contractSource === 'user' ? 'user' : 'catalog',
      }),
    }
    applyNewLook(
      activeLookFromSource(
        opened,
        request,
        source.kind === 'catalog' ? 'online' : 'file',
        { lookSha256, sourceSha256: lookSourceSha256(source) },
      ),
      ctx,
    )
    return 'loaded'
  } catch (err) {
    if (!mayApply()) return 'aborted'
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return 'failed'
  }
}

/**
 * Remove a look from the library. The active look it stood for stays on the
 * page as a candidate, so nothing the photo draws changes.
 */
export async function removeLibraryLook(
  lookSha256: string,
  ctx: LookLoadContext,
): Promise<boolean> {
  try {
    const library = await ctx.looks.library()
    if (!library) {
      ctx.services.notify({ kind: 'library-unavailable' })
      return false
    }
    const outcome = await library.remove(lookSha256)
    if (outcome.kind !== 'removed') return false
    const current = ctx.store.getActiveLook()
    if (current?.libraryId === lookSha256)
      ctx.store.setActiveLook({ ...current, libraryId: null, keptSource: null })
    return true
  } catch (err) {
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return false
  }
}

/**
 * Follow the library with the page: an active look that stands for a look
 * the library no longer holds readably (another tab removed it, or a Keep
 * replaced it after the page moved on) is a candidate again.
 */
export function reconcileActiveLook(
  entries: readonly LibraryEntry[],
  store: LookLoadContext['store'],
): void {
  const current = store.getActiveLook()
  if (!current?.libraryId) return
  const held = entries.find(
    (entry) => entry.state === 'ok' && entry.lookSha256 === current.libraryId,
  )
  if (!held || held.state !== 'ok') {
    store.setActiveLook({ ...current, libraryId: null, keptSource: null })
    return
  }
  // Another tab may have kept the look from other bytes.
  const source = lookSourceSha256(held.record.provenance.source)
  if (source !== current.keptSource)
    store.setActiveLook({ ...current, keptSource: source })
}

/** A look the library keeps, as its source and contract file, or null after saying why not. */
export async function exportLibraryLook(
  lookSha256: string,
  ctx: LookLoadContext,
): Promise<LookExport | null> {
  try {
    const library = await ctx.looks.library()
    if (!library) {
      ctx.services.notify({ kind: 'library-unavailable' })
      return null
    }
    const exported = await library.exportLook(lookSha256)
    if (!exported) ctx.services.notify({ kind: 'load-failed', message: null })
    return exported
  } catch (err) {
    ctx.services.notify({
      kind: 'load-failed',
      message: err instanceof Error ? err.message : null,
    })
    return null
  }
}

/** Leave the photo without a look; strength returns to the default. */
export function clearActiveLook(ctx: LookLoadContext): void {
  ++ctx.sequence.current
  const had = ctx.store.getActiveLook() !== null
  ctx.store.setActiveLook(null)
  ctx.store.setColorIntent((prev) =>
    prev.intensity === DEFAULT_LOOK_INTENSITY
      ? prev
      : { ...prev, intensity: DEFAULT_LOOK_INTENSITY },
  )
  if (had) ctx.services.invalidateExportGraph()
}
