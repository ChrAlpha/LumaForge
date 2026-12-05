import type {
  NormalizedSelectiveColorBands,
  PreviewHistogramState,
} from '@lumaforge/luma-color-runtime'
import { NEUTRAL_SELECTIVE_COLOR } from '@lumaforge/luma-color-runtime'
import type { RenderResult } from '@testing-library/react'
import { act, render } from '@testing-library/react'
import { atom, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { useMemo, useRef, useState } from 'react'
import { onTestFinished } from 'vitest'

import { jotaiStore } from '~/lib/jotai'

import type { ActiveLook } from '../model/active-look'
import type { ProcessingStatus } from '../model/workflow'
import { lookPageState } from '../services/look/active-look'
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
import type { ReferenceScene } from './ReferenceRenderContext'
import { ReferenceSceneContext } from './ReferenceRenderContext'
import type { ToneValue } from './tone-fields'
import { TONE_NEUTRAL } from './tone-fields'
import { toolAvailabilityFixture } from './tool-availability.fixture'

/**
 * The facts a surface reads from the production store, seeded there before
 * the surface renders: the stored intent (adjustments and look strength),
 * the workflow stage and its progress.
 */
interface RawToolStoreFacts {
  /** An active look under this title, whose contract resolves. */
  lookTitle?: string | null
  /** The active look itself, when a title does not say enough (a recipe). */
  activeLook?: ActiveLook
  /** Needs an active look (`lookTitle`) unless it is the default. */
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
    /**
     * The reference scene, through its owner's context: loading before a
     * RAW, none with one, unless stated.
     */
    referenceScene?: ReferenceScene | null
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
  const lookTitle = props.activeLook?.title ?? props.lookTitle
  if (!lookTitle && intensity !== DEFAULT_LOOK_INTENSITY) {
    throw new Error('A look strength needs an active look (lookTitle)')
  }
  setProcessingParams({
    ...getProcessingParams(),
    ...TONE_NEUTRAL,
    ...props.tone,
    ...COLOR_NEUTRAL,
    ...props.color,
    selectiveColor: props.selectiveColor ?? NEUTRAL_SELECTIVE_COLOR,
    ...(lookTitle ? { intensity } : {}),
  })
  setActiveLook(
    props.activeLook ??
      (lookTitle ? testActiveLook({ title: lookTitle }) : null),
  )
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
    onLookContractTry: (profile) => latest.current.onLookContractTry?.(profile),
    onLookKeep: () => latest.current.onLookKeep?.(),
    onLookOpen: (id) => latest.current.onLookOpen?.(id),
    onLookRemove: (id) => latest.current.onLookRemove?.(id),
    onLookExport: (id) => latest.current.onLookExport?.(id),
    onLookCompile: (order, signal) =>
      latest.current.onLookCompile?.(order, signal),
    onCompiledTake: (outcome) => latest.current.onCompiledTake?.(outcome),
    onCompiledCardWrite: (outcome) =>
      latest.current.onCompiledCardWrite?.(outcome),
    onLookVerify: (order, signal) =>
      latest.current.onLookVerify?.(order, signal),
    onRecipeStart: () => latest.current.onRecipeStart?.(),
    onRecipeEdit: (draft) => latest.current.onRecipeEdit?.(draft),
    onRecipeSample: (u, v) => latest.current.onRecipeSample?.(u, v) ?? null,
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
    lookTitle,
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
  // Production derives the look page from the active look; a test that
  // names a look gets the page of the look the store holds.
  if (lookTitle && facts.lookPage === undefined)
    facts.lookPage = lookPageState(testActiveLook({ title: lookTitle }))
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
  const stats = useMemo(() => atom(props.stats ?? null), [props.stats])
  const histogram = useMemo(
    () =>
      atom<PreviewHistogramState>(
        props.histogram ?? { state: 'unavailable', reason: 'no-image' },
      ),
    [props.histogram],
  )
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
        <RawPreviewStatsContext value={stats}>
          <RawPreviewHistogramContext value={histogram}>
            <ReferenceSceneContext
              value={
                props.referenceScene !== undefined
                  ? props.referenceScene
                  : props.hasImage
                    ? null
                    : { status: 'loading' }
              }
            >
              {children}
            </ReferenceSceneContext>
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
export function seedRawToolStore(facts: RawToolStoreFacts = {}) {
  onTestFinished(resetToolStore)
  act(() => seedToolStore(facts))
}

/**
 * Render a part of a surface inside the providers the surfaces read, the
 * production store seeded with the facts. The store returns to its
 * defaults when the test finishes.
 */
export function renderInToolProviders(
  ui: ReactNode,
  props: RawToolSurfaceFixtureProps = {},
): RenderResult {
  onTestFinished(resetToolStore)
  act(() => seedToolStore(props))
  const wrapped = (next: ReactNode) => (
    <Provider store={jotaiStore}>
      <FixtureToolProviders props={props}>{next}</FixtureToolProviders>
    </Provider>
  )
  const result = render(wrapped(ui))
  // A rerender keeps the providers, so the part keeps its state.
  return { ...result, rerender: (next) => result.rerender(wrapped(next)) }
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
