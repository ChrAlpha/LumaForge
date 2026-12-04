import type {
  IngestRefusal,
  LookFidelityReport,
} from '@lumaforge/look-compiler'
import type {
  LUTContractResolution,
  LUTContractSelection,
  LUTGridSize,
  ParsedLUT,
  RecipeControlPoint,
} from '@lumaforge/luma-color-runtime'
import {
  buildStoredContractSelection,
  createRecipeLook,
  createTableLook,
  generateIdentityLUT,
} from '@lumaforge/luma-color-runtime'
import type { ExportGeometry } from '@lumaforge/render-engine/export'
import type { LookSource } from '@lumaforge/render-engine/manifest'
import {
  fileLookSource,
  fingerprintLook,
  IdentifiedLook,
  lookIdentity,
  lookSourceSha256,
} from '@lumaforge/render-engine/manifest'

import type { CompiledArtifact } from '~/lib/looks/look-compile'
import type { DecodedPreviewFrame } from '~/lib/preview/preview-frame'
import type { DecodedImage } from '~/lib/raw/decoder'

import type { ActiveLook } from '../model/active-look'
import type { ImageSession, TransformState } from '../model/session'
import {
  createImageSession,
  createTransformState,
} from '../model/session-factory'
import type { LookPageState } from '../services/look/active-look'
import { lookPageState } from '../services/look/active-look'
import { recipeRequest } from '../services/look/recipe-draft'
import type {
  TransformEvent,
  TransformStatus,
} from '../services/transform/transform-state'
import {
  deriveTransformStatus,
  reduceTransformState,
} from '../services/transform/transform-state'

export type TestSessionOverrides = Omit<
  Partial<ImageSession>,
  'sourceFile' | 'previewBundle' | 'viewState' | 'exportState'
> & {
  sourceFile?: Partial<ImageSession['sourceFile']>
  previewBundle?: Partial<ImageSession['previewBundle']>
  viewState?: Partial<ImageSession['viewState']>
  exportState?: Partial<ImageSession['exportState']>
}

/**
 * A session as a load creates it, with a fixed id and creation time a test
 * can name. The source file, preview bundle, view and export records merge
 * their overrides over the fresh session's; the Transform belongs to the id.
 */
export function createTestSession({
  id = 'session-1',
  sourceFile,
  previewBundle,
  viewState,
  exportState,
  ...overrides
}: TestSessionOverrides = {}): ImageSession {
  const fresh = createImageSession(new File(['raw'], 'frame.ARW'))
  return {
    ...fresh,
    id,
    createdAt: 1,
    transform: createTransformState(id),
    ...overrides,
    sourceFile: { ...fresh.sourceFile, ...sourceFile },
    previewBundle: { ...fresh.previewBundle, ...previewBundle },
    viewState: { ...fresh.viewState, ...viewState },
    exportState: { ...fresh.exportState, ...exportState },
  }
}

/**
 * A session whose quick and bounded-HQ previews landed, shown at bounded HQ,
 * with the export probe answered for the full frame. Overrides merge into the
 * same records as `createTestSession`'s.
 */
export function createLoadedTestSession({
  previewBundle,
  exportState,
  ...overrides
}: TestSessionOverrides = {}): ImageSession {
  return createTestSession({
    ...overrides,
    previewBundle: {
      quickDecodePreview: { status: 'ready', width: 800, height: 600 },
      boundedHqPreview: { status: 'ready', width: 1600, height: 1200 },
      displaySource: 'bounded-hq',
      ...previewBundle,
    },
    exportState: {
      fullResCapability: { status: 'supported', width: 1600, height: 1200 },
      ...exportState,
    },
  })
}

/**
 * A decoded quick frame in the one layout a decode produces, RGB16 linear
 * ProPhoto, with zeroed pixels sized to the frame unless `data` is given.
 */
export function createTestDecodedImage(
  overrides: Partial<DecodedImage> = {},
): DecodedImage {
  const width = overrides.width ?? 400
  const height = overrides.height ?? 300
  return {
    width,
    height,
    data: new Uint16Array(width * height * 3),
    source: 'quick',
    metadata: { width, height },
    renderExposure: { ev: 0, multiplier: 1, source: 'identity' },
    ...overrides,
  }
}

/** The descriptor of an accepted quick frame, 400x300 unless given. */
export function createTestDecodedFrame(
  overrides: Partial<DecodedPreviewFrame> = {},
): DecodedPreviewFrame {
  return {
    sessionId: 'session-1',
    frameId: 'decoded-frame-1',
    stage: 'quick',
    width: 400,
    height: 300,
    exposure: {
      kind: 'unpinned',
      value: { ev: 0, multiplier: 1, source: 'identity' },
    },
    quickPredecessorFrameId: null,
    ...overrides,
  }
}

const SAMPLE_GEOMETRY: ExportGeometry = {
  matrix: [0.999, -0.035, 0.018, 0.035, 0.999, -0.017, 0, 0, 1],
  constrainCrop: true,
}

/**
 * A source's Transform driven to `status` through the events the preview
 * raises: an edit and its frame capture, then the request, its answer, its
 * failure, or a capture failure.
 */
export function transformAt(
  status: TransformStatus,
  sourceId = 'session-1',
  geometry: ExportGeometry = SAMPLE_GEOMETRY,
): TransformState {
  const neutral = createTransformState(sourceId)
  const frame = { sourceId, captureKey: 'k', clientEpoch: 1 }
  const request = { ...frame, requestId: 1, geometry }
  const events: TransformEvent[] = []
  if (status !== 'neutral') {
    events.push(
      {
        type: 'edit',
        sourceId,
        intent: { manual: { ...neutral.intent.manual, rotate: 2 } },
      },
      { type: 'capture', ...frame },
    )
  }
  if (status === 'pending' || status === 'accepted' || status === 'invalid') {
    events.push({ type: 'request', ...request })
  }
  if (status === 'accepted') {
    events.push({
      type: 'rendered',
      ...request,
      frame: { width: 800, height: 600 },
    })
  }
  if (status === 'invalid') {
    events.push({
      type: 'render-failed',
      ...frame,
      requestId: 1,
      failure: 'transform',
    })
  }
  if (status === 'unavailable')
    events.push({ type: 'capture-failed', ...frame })
  const state = events.reduce(reduceTransformState, neutral)
  if (deriveTransformStatus(state) !== status) {
    throw new Error(`expected a ${status} Transform`)
  }
  return state
}

/** An identity `.cube` of `size` points per axis, titled `title`. */
export function createTestCube(title: string, size = 17): string {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`]
  const step = 1 / (size - 1)
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        lines.push(`${r * step} ${g * step} ${b * step}`)
      }
    }
  }
  return lines.join('\n')
}

/**
 * A `.cube` file of `createTestCube`; jsdom's File cannot read text, so the
 * file answers `text()` itself.
 */
export function createTestCubeFile(title: string, name: string, size = 17) {
  const content = createTestCube(title, size)
  return Object.assign(new File([content], name), {
    text: () => Promise.resolve(content),
  })
}

/** A `.cube` file whose bytes arrive only when the test calls `finishRead`. */
export function createDeferredTestCubeFile(title: string, name: string) {
  const bytes = new TextEncoder().encode(createTestCube(title))
  let finishRead!: () => void
  const read = new Promise<ArrayBuffer>((resolve) => {
    finishRead = () => resolve(bytes.buffer)
  })
  const file = new File([bytes], name)
  Object.defineProperty(file, 'arrayBuffer', { value: () => read })
  return { file, finishRead }
}

const DISPLAY_SRGB: LUTContractSelection = {
  role: 'display-look',
  inputProfile: 'display-srgb',
}

/**
 * An active look over an identity table, built as the ingest rules build one:
 * under `contract` it resolves (or, with `refusal`, the look rules refuse it);
 * with `contract: null` it waits for one. The source is a file unless given.
 */
export function testActiveLook({
  contract = DISPLAY_SRGB,
  refusal,
  table = generateIdentityLUT(17),
  title = 'Test Look',
  filename = 'test-look.cube',
  source,
  declared,
  origin = 'file',
  libraryId = null,
}: {
  contract?: LUTContractSelection | null
  refusal?: IngestRefusal
  table?: ParsedLUT
  title?: string
  filename?: string
  source?: LookSource
  declared?: LUTContractResolution
  origin?: ActiveLook['origin']
  libraryId?: string | null
} = {}): ActiveLook {
  const bytes = new TextEncoder().encode(`${title}\n${table.size}`)
  const lookSource = source ?? fileLookSource(filename, 'a'.repeat(64))
  const base = {
    origin,
    request: { bytes, filename },
    format: 'cube' as const,
    title,
    size: table.size,
    source: lookSource,
    declared: declared ?? table.profileResolution,
    libraryId,
    // The library holds it from these bytes.
    keptSource: libraryId ? lookSourceSha256(lookSource) : null,
  }
  if (contract === null) return { ...base, state: { kind: 'unconfirmed' } }
  const stored = buildStoredContractSelection(contract)
  if (!stored.ok) throw new Error(stored.issues[0].message)
  if (refusal)
    return {
      ...base,
      state: { kind: 'refused', contract: stored.value, refusal },
    }
  const resolved = createTableLook(table, contract)
  if (!resolved.ok) throw new Error(resolved.issues[0].message)
  const identity = lookIdentity(resolved.look)
  return {
    ...base,
    state: {
      kind: 'look',
      look: new IdentifiedLook(resolved.look),
      contract: stored.value,
      record: {
        schema: 'lumaforge.look.v1',
        look_sha256: fingerprintLook(identity),
        identity,
        title,
        provenance: {
          source: lookSource,
          contract_source: 'file-metadata',
          assumptions: resolved.assumptions,
        },
      },
    },
  }
}

/**
 * The active look of a recipe the page authored: `points` at the default
 * grid, resolved as the look engine resolves its written document.
 */
export function testRecipeActiveLook({
  title = 'New recipe',
  size = 33,
  points = [],
  libraryId = null,
}: {
  title?: string
  size?: LUTGridSize
  points?: readonly RecipeControlPoint[]
  libraryId?: string | null
} = {}): ActiveLook {
  const built = createRecipeLook({ controlPoints: points }, size)
  if (!built.ok) throw new Error(built.issues[0].message)
  const request = recipeRequest({ title, size, points })
  const identity = lookIdentity(built.look)
  const lookSource = fileLookSource(request.filename, 'b'.repeat(64), 'recipe')
  // The contract a recipe document fixes: display sRGB in and out.
  const contract = buildStoredContractSelection(DISPLAY_SRGB)
  if (!contract.ok) throw new Error(contract.issues[0].message)
  return {
    origin: 'file',
    request,
    format: 'recipe',
    title,
    size: built.look.operator.size,
    source: lookSource,
    declared: { kind: 'unknown' },
    libraryId,
    keptSource: libraryId ? lookSourceSha256(lookSource) : null,
    state: {
      kind: 'look',
      look: new IdentifiedLook(built.look),
      contract: contract.value,
      record: {
        schema: 'lumaforge.look.v1',
        look_sha256: fingerprintLook(identity),
        identity,
        title,
        provenance: {
          source: lookSource,
          contract_source: 'format-rule',
          assumptions: built.assumptions,
        },
      },
    },
  }
}

/** The page of a test look the library keeps, or of a candidate. */
export function testLookPage({
  kept = true,
  title = 'Warm Fade',
}: { kept?: boolean; title?: string } = {}): LookPageState {
  const active = testActiveLook({ title })
  if (active.state.kind !== 'look') throw new Error('expected a look')
  return lookPageState(
    kept
      ? testActiveLook({ title, libraryId: active.state.record.look_sha256 })
      : active,
  )
}

/**
 * The fields of a fidelity report a look page reads: its verdict, the
 * pipeline's overall statistics and model, the target and its options, and
 * the labels.
 */
export function testFidelityReport({
  verdict = 'close',
  p50 = 0.12,
  p95 = 0.48,
  targetId = 'adobe-rgbtable-xmp',
  options = {},
  labels = [],
  sha256 = 'r'.repeat(64),
}: {
  verdict?: LookFidelityReport['verdict']
  p50?: number
  p95?: number
  targetId?: LookFidelityReport['target']['id']
  options?: LookFidelityReport['target']['options']
  labels?: readonly string[]
  sha256?: string
} = {}): LookFidelityReport {
  return {
    report_sha256: sha256,
    verdict,
    target: { id: targetId, version: 1, options },
    labels,
    encoding: null,
    pipeline: {
      overall: { n: 847, p50, p95, p99: p95, max: p95, mean: p50 },
      // The classes a verdict gates, measured as the whole set.
      classes: {
        gray: { n: 64, p50, p95, p99: p95, max: p95, mean: p50 },
        skin: { n: 64, p50, p95, p99: p95, max: p95, mean: p50 },
      },
      model: { id: 'acr-rgbtable-display', version: 1, validation: 'spec' },
    },
  } as unknown as LookFidelityReport
}

/** A compiled file as the compile worker answers it: a LUMIX card file by default. */
export function testCompiledArtifact(
  patch: Partial<CompiledArtifact> = {},
): CompiledArtifact {
  return {
    bytes: new Uint8Array(1),
    sha256: 'b'.repeat(64),
    filename: 'WARMFADE.CUBE',
    delivery: 'card-root',
    title: 'Warm Fade',
    ...patch,
  }
}
