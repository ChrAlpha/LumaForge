import type {
  NormalizedSelectiveColorBands,
  PreviewHistogramState,
} from '@lumaforge/luma-color-runtime'
import { NEUTRAL_SELECTIVE_COLOR } from '@lumaforge/luma-color-runtime'
import type { RenderResult } from '@testing-library/react'
import { act, render } from '@testing-library/react'
import { Provider } from 'jotai'
import type { ReactNode } from 'react'
import { useRef, useState } from 'react'
import { onTestFinished } from 'vitest'

import { jotaiStore } from '~/lib/jotai'

import type { ProcessingStatus } from '../model/workflow'
import { DEFAULT_LOOK_INTENSITY } from '../services/look/look-strength'
import { setHdrExport } from '../state/export-options.atoms'
import { setCurrentSession } from '../state/session.atoms'
import {
  getProcessingParams,
  setActiveLook,
  setProcessingParams,
  setProcessingStatus,
  setProgress,
} from '../state/workflow.atoms'
import { testActiveLook } from '../test-support/builders'
import { resetToDefaults } from '../test-support/workflow-store'
import type { ColorValue } from './color-fields'
import { COLOR_NEUTRAL } from './color-fields'
import { RawToolSurface } from './RawToolSurface'
import type {
  RawPreviewStats,
  RawToolCommands,
  RawWorkflowSurfaceState,
} from './RawWorkflowContext'
import {
  RawPreviewHistogramContext,
  RawPreviewStatsContext,
  RawToolCommandsContext,
  RawWorkflowContext,
} from './RawWorkflowContext'
import type { ToneValue } from './tone-fields'
import { TONE_NEUTRAL } from './tone-fields'
import { toolAvailabilityFixture } from './tool-availability.fixture'

/**
 * The facts a surface reads from the production store, seeded there before
 * the surface renders: the stored intent (adjustments and look strength),
 * the workflow stage and its progress.
 */
interface RawToolStoreFacts {
  /** Needs an applied LUT (`currentLutName`) unless it is the default. */
  activeIntensity?: number
  tone?: Partial<ToneValue>
  color?: Partial<ColorValue>
  selectiveColor?: NormalizedSelectiveColorBands
  /** The stage is `exporting`; otherwise `processing` or `ready`. */
  isExporting?: boolean
  progress?: number
  /** The full-resolution export also writes the HDR gain map. */
  hdrExport?: boolean
}

/**
 * What a surface test states, as flat facts. The fixture splits them the
 * way production does: store facts into the production store, commands into
 * the commands provider, and the rest into the workflow context. A command
 * the test leaves out does nothing.
 */
export type RawToolSurfaceFixtureProps = RawToolStoreFacts &
  Partial<RawToolCommands> &
  Partial<RawWorkflowSurfaceState> & {
    /** The preview histogram, through its own provider. */
    histogram?: PreviewHistogramState
    /** The preview stats, through their own provider. */
    stats?: RawPreviewStats | null
  }

const CONTEXT_DEFAULTS: Omit<RawWorkflowSurfaceState, 'toolAvailability'> = {
  viewMode: 'processed',
  compareSupported: true,
  canExport: false,
  canPreviewExport: false,
  exportBlockedByLookContract: false,
  deliveredExportSize: null,
  previewSuspended: false,
  interruptionNote: null,
  currentLutName: null,
  appliedLut: null,
  lookContract: null,
  lookPage: null,
  lookLibrary: { status: 'ready', entries: [] },
  previewLookReason: null,
  previewAspect: null,
  isProcessing: false,
  exportResult: null,
  exportShareCapability: { available: false, reasonCode: 'no-result' },
  hasImage: false,
  fileName: '',
  supportLevel: 'experimental',
  metadata: null,
}

/** The stage the store holds for the facts, as the availability reads it. */
function statusFor(props: RawToolSurfaceFixtureProps): ProcessingStatus {
  if (props.isExporting) return 'exporting'
  return props.isProcessing ? 'processing' : 'ready'
}

function resetToolStore() {
  setCurrentSession(null)
  resetToDefaults()
}

/**
 * Write the store facts the way the workflow holds them: the color intent,
 * its look strength included, and for an applied look the active look.
 */
function seedToolStore(props: RawToolSurfaceFixtureProps) {
  resetToolStore()
  const intensity = props.activeIntensity ?? DEFAULT_LOOK_INTENSITY
  const lutName = props.currentLutName
  if (!lutName && intensity !== DEFAULT_LOOK_INTENSITY) {
    throw new Error('A look strength needs an applied LUT (currentLutName)')
  }
  setProcessingParams({
    ...getProcessingParams(),
    ...TONE_NEUTRAL,
    ...props.tone,
    ...COLOR_NEUTRAL,
    ...props.color,
    selectiveColor: props.selectiveColor ?? NEUTRAL_SELECTIVE_COLOR,
    ...(lutName ? { intensity } : {}),
  })
  setActiveLook(lutName ? testActiveLook({ title: lutName }) : null)
  setProcessingStatus(statusFor(props))
  setProgress(props.progress ?? 0)
  setHdrExport(props.hdrExport === true)
}

/**
 * Commands that keep their identity while the surface stays mounted, each
 * reaching the callback the test rendered last.
 */
function createFixtureCommands(latest: {
  readonly current: RawToolSurfaceFixtureProps
}): RawToolCommands {
  return {
    onIntensityChange: (value) => latest.current.onIntensityChange?.(value),
    onToneChange: (value) => latest.current.onToneChange?.(value),
    onToneReset: () => latest.current.onToneReset?.(),
    onColorChange: (value) => latest.current.onColorChange?.(value),
    onColorReset: () => latest.current.onColorReset?.(),
    onSelectiveColorChange: (band, shift) =>
      latest.current.onSelectiveColorChange?.(band, shift),
    onSelectiveColorReset: () => latest.current.onSelectiveColorReset?.(),
    onLookLoad: (files) => latest.current.onLookLoad?.(files),
    onLookClear: () => latest.current.onLookClear?.(),
    onLutProfileSelect: (profile) =>
      latest.current.onLutProfileSelect?.(profile),
    onLookContractTry: (profile) => latest.current.onLookContractTry?.(profile),
    onLookKeep: () => latest.current.onLookKeep?.(),
    onLookOpen: (id) => latest.current.onLookOpen?.(id),
    onLookRemove: (id) => latest.current.onLookRemove?.(id),
    onLookExport: (id) => latest.current.onLookExport?.(id),
    onViewModeChange: (mode) => latest.current.onViewModeChange?.(mode),
    onCompareSplitChange: (split) =>
      latest.current.onCompareSplitChange?.(split),
    onCompareReset: () => latest.current.onCompareReset?.(),
    onExport: () => latest.current.onExport?.(),
    onHdrExportChange: (on) => latest.current.onHdrExportChange?.(on),
    onHdrPreviewChange: (choice) => latest.current.onHdrPreviewChange?.(choice),
    onPreviewExport: () => latest.current.onPreviewExport?.(),
    onShareExport: () => latest.current.onShareExport?.(),
    onDownloadExport: () => latest.current.onDownloadExport?.(),
    onDownloadExportManifest: () => latest.current.onDownloadExportManifest?.(),
    onCopyExport: () => latest.current.onCopyExport?.(),
    onReplaceFile: () => latest.current.onReplaceFile?.(),
    onResetSession: () => latest.current.onResetSession?.(),
    onPrepareRuntime: () => latest.current.onPrepareRuntime?.(),
  }
}

/**
 * The context facts the test stated: neither a store fact, which the
 * surfaces read back from the store, nor a command, which they call through
 * the commands provider.
 */
function contextFacts(
  props: RawToolSurfaceFixtureProps,
  commands: RawToolCommands,
): Partial<RawWorkflowSurfaceState> {
  const {
    activeIntensity: _activeIntensity,
    tone: _tone,
    color: _color,
    selectiveColor: _selectiveColor,
    isExporting: _isExporting,
    progress: _progress,
    hdrExport: _hdrExport,
    histogram: _histogram,
    stats: _stats,
    ...rest
  } = props
  const facts: Partial<RawWorkflowSurfaceState> = Object.fromEntries(
    Object.entries(rest).filter(([name]) => !(name in commands)),
  )
  // Production derives the look page and the look's name from one active
  // look; a test that names a look gets the candidate page for it.
  if (facts.currentLutName && facts.lookPage === undefined)
    facts.lookPage = {
      title: facts.currentLutName,
      standing: 'candidate',
      libraryId: null,
      format: 'cube',
      source: {
        kind: 'file',
        format: 'cube',
        filename: facts.currentLutName,
        sha256: 'a'.repeat(64),
      },
      lookSha256: null,
      hdrRendition: null,
    }
  return facts
}

/**
 * The provider boundary the surfaces read: the workflow context with the
 * context facts, and the commands provider. The store facts are in the
 * production store, where the surfaces' slices read them.
 */
function FixtureToolProviders({
  props,
  children,
}: {
  props: RawToolSurfaceFixtureProps
  children: ReactNode
}) {
  const latest = useRef(props)
  latest.current = props
  const [commands] = useState(() => createFixtureCommands(latest))
  return (
    <RawWorkflowContext
      value={{
        ...CONTEXT_DEFAULTS,
        ...contextFacts(props, commands),
        toolAvailability:
          props.toolAvailability ?? toolAvailabilityFixture(props),
      }}
    >
      <RawToolCommandsContext value={commands}>
        <RawPreviewStatsContext value={props.stats ?? null}>
          <RawPreviewHistogramContext
            value={
              props.histogram ?? { state: 'unavailable', reason: 'no-image' }
            }
          >
            {children}
          </RawPreviewHistogramContext>
        </RawPreviewStatsContext>
      </RawToolCommandsContext>
    </RawWorkflowContext>
  )
}

function surfaceTree(props: RawToolSurfaceFixtureProps) {
  return (
    <Provider store={jotaiStore}>
      <FixtureToolProviders props={props}>
        <RawToolSurface />
      </FixtureToolProviders>
    </Provider>
  )
}

export type RawToolSurfaceRenderResult = Omit<RenderResult, 'rerender'> & {
  /** Seed the store with the new facts, then render them. */
  rerender: (props: RawToolSurfaceFixtureProps) => void
}

/**
 * Seed the production store with store facts alone, for a test that renders
 * a part of a surface that reads its own store slice. The store returns to
 * its defaults when the test finishes.
 */
export function seedRawToolStore(
  facts: RawToolStoreFacts & { currentLutName?: string | null } = {},
) {
  onTestFinished(resetToolStore)
  act(() => seedToolStore(facts))
}

/**
 * Render the tool surface through the production store and its providers.
 * Unset availability is the provider's, derived from the same facts. The
 * store returns to its defaults when the test finishes.
 */
export function renderRawToolSurface(
  props: RawToolSurfaceFixtureProps = {},
): RawToolSurfaceRenderResult {
  onTestFinished(resetToolStore)
  act(() => seedToolStore(props))
  const result = render(surfaceTree(props))
  return {
    ...result,
    rerender: (next) => {
      act(() => seedToolStore(next))
      result.rerender(surfaceTree(next))
    },
  }
}
