import { describe, expect, it } from 'vitest'

import type { ProcessingStatus } from '../../model/workflow'
import type { TransformExportBlock } from '../transform/transform-state'
import type {
  ToolAction,
  ToolAvailability,
  ToolAvailabilityInput,
  TransformPreviewObservation,
} from './derive-tool-availability'
import { deriveToolAvailability } from './derive-tool-availability'
import type { RawReasonCode } from './raw-reason'

const STATUSES: ProcessingStatus[] = [
  'idle',
  'warming',
  'loading',
  'decoding',
  'processing',
  'exporting',
  'ready',
  'error',
]
const BUSY = new Set<ProcessingStatus>([
  'warming',
  'loading',
  'decoding',
  'processing',
  'exporting',
])
const EXPORT_BLOCKS: Array<TransformExportBlock | null> = [
  null,
  'pending',
  'invalid',
  'unavailable',
]
type TransformAction = Extract<ToolAction, `transform${string}`>
type SurfaceAction = Exclude<ToolAction, TransformAction>

const ACTIONS: SurfaceAction[] = [
  'edit',
  'strength',
  'lookChange',
  'originalView',
  'split',
  'splitReset',
  'exportEntry',
  'fullExport',
  'hqExport',
  'hdrExport',
  'hdrPreview',
  'delivery',
  'restorePreview',
]
const TRANSFORM_ACTIONS: TransformAction[] = [
  'transformGeometry',
  'transformOverlay',
  'transformReset',
]
function input(
  overrides: Partial<ToolAvailabilityInput> = {},
): ToolAvailabilityInput {
  return {
    surface: 'desktop',
    hasImage: true,
    status: 'ready',
    executor: 'webgpu',
    previewSuspended: false,
    transformActive: false,
    transformOverlayShown: false,
    transformExportBlock: null,
    hasActiveLook: true,
    hasAppliedLook: true,
    canExport: true,
    lookContractBlocksExport: false,
    canPreviewExport: true,
    hasExportResult: false,
    ...overrides,
  }
}

/**
 * The rules the tool surfaces apply today, written out the way the desktop
 * rail, the mobile chrome and lens controller, the stages and the tool
 * provider state them. The selector has to agree with them on every input.
 */
function currentSurfaceRules(
  i: ToolAvailabilityInput,
): Record<SurfaceAction, boolean> {
  const busy = BUSY.has(i.status)
  const exporting = i.status === 'exporting'
  const released = i.previewSuspended
  const cpu = i.executor === 'cpu'
  const fullExport = i.canExport && !i.transformExportBlock && !busy
  const hqExport =
    i.canPreviewExport && !i.transformActive && !i.transformExportBlock && !busy
  const delivery = i.hasExportResult
  const restorePreview = i.hasImage && released && !busy
  const hdrPreview =
    i.hasImage && !exporting && !released && !i.transformOverlayShown

  // Before a source both surfaces try looks on the reference scene: they
  // change the look and its strength, and compare a look that draws with
  // the frame without it on either executor, until an export runs.
  const sceneCompare = !exporting && i.hasAppliedLook

  if (i.surface === 'desktop') {
    const editorDisabled = !i.hasImage || exporting || released
    return {
      edit: !editorDisabled,
      // The look's strength draws on the reference frame before a source.
      strength: !(exporting || released) && i.hasAppliedLook,
      lookChange: !(exporting || released),
      // The CPU stage's own toggle, or the GPU stage's view mode; the
      // export-ready handoff replaces either while the preview is released.
      originalView: i.hasImage ? !released && !i.transformActive : sceneCompare,
      // Only a loaded photo moves to the CPU stage or the handoff.
      split: i.hasImage
        ? !exporting && !i.transformActive && !cpu && !released
        : sceneCompare,
      // The reset follows the split: the photo's, or the reference's.
      splitReset: i.hasImage
        ? !exporting && !i.transformActive && !cpu && !released
        : sceneCompare,
      exportEntry: true,
      fullExport,
      hqExport,
      hdrExport: !exporting,
      hdrPreview,
      delivery,
      restorePreview,
    }
  }

  const exportEntry = i.hasImage && !(busy && !exporting)
  const mobileEditorDisabled = !i.hasImage || busy || released
  const handoffActive = i.hasImage && (busy || released)
  const lensVisible = i.hasImage && !handoffActive
  // Over a photo the Look deck waits for any busy stage; before one, only
  // for an export, as on desktop.
  const lookChange = i.hasImage ? !(busy || released) : !(exporting || released)
  return {
    edit: !mobileEditorDisabled,
    strength: lookChange && i.hasAppliedLook,
    lookChange,
    originalView: i.hasImage ? lensVisible && !i.transformActive : sceneCompare,
    split: i.hasImage
      ? lensVisible && !i.transformActive && !cpu
      : sceneCompare,
    splitReset: i.hasImage
      ? lensVisible && !i.transformActive && !cpu
      : sceneCompare,
    exportEntry,
    // The export panel, and the result in it, is reached only through the
    // topbar action.
    fullExport: exportEntry && fullExport,
    hqExport: exportEntry && hqExport,
    hdrExport: exportEntry && !exporting,
    hdrPreview: exportEntry && hdrPreview,
    delivery: exportEntry && delivery,
    restorePreview,
  }
}

/**
 * Every observation the Transform preview can report: a frame to capture
 * needs a loaded source and a preview that is not released, and a current
 * answer needs a frame that did not fail.
 */
function* everyTransformPreview(
  hasImage: boolean,
  previewSuspended: boolean,
): Generator<TransformPreviewObservation | undefined> {
  yield undefined
  for (const canCapture of hasImage && !previewSuspended
    ? [false, true]
    : [false])
    for (const workerReady of [false, true])
      for (const captureFailed of [false, true])
        for (const current of canCapture && !captureFailed
          ? [false, true]
          : [false])
          yield { canCapture, workerReady, captureFailed, current }
}

function* everyTransformInput(): Generator<ToolAvailabilityInput> {
  for (const surface of ['desktop', 'mobile'] as const)
    for (const hasImage of [false, true])
      for (const status of STATUSES)
        for (const executor of ['webgpu', 'cpu'] as const)
          for (const previewSuspended of [false, true])
            for (const transformActive of [false, true])
              for (const transformPreview of everyTransformPreview(
                hasImage,
                previewSuspended,
              ))
                yield input({
                  surface,
                  hasImage,
                  status,
                  executor,
                  previewSuspended,
                  transformActive,
                  transformOverlayShown: transformActive,
                  transformExportBlock: transformActive ? null : 'pending',
                  transformPreview,
                })
}

function* everyInput(): Generator<ToolAvailabilityInput> {
  for (const surface of ['desktop', 'mobile'] as const)
    for (const hasImage of [false, true])
      for (const status of STATUSES)
        for (const executor of ['webgpu', 'cpu'] as const)
          for (const previewSuspended of [false, true])
            for (const transformActive of [false, true])
              for (const transformExportBlock of EXPORT_BLOCKS)
                for (const hasAppliedLook of [false, true])
                  for (const canExport of [false, true])
                    for (const lookContractBlocksExport of [false, true])
                      for (const canPreviewExport of [false, true])
                        for (const hasExportResult of [false, true])
                          yield {
                            surface,
                            hasImage,
                            status,
                            executor,
                            previewSuspended,
                            transformActive,
                            // A committed Transform always shows its
                            // overlay; guides alone are checked below.
                            transformOverlayShown: transformActive,
                            transformExportBlock,
                            // A look applies only once it is active.
                            hasActiveLook: hasAppliedLook,
                            hasAppliedLook,
                            canExport,
                            lookContractBlocksExport: canExport
                              ? false
                              : lookContractBlocksExport,
                            canPreviewExport,
                            hasExportResult,
                          }
}

function availableActions(result: ToolAvailability) {
  return ACTIONS.filter((action) => result[action].available)
}

describe('deriveToolAvailability', () => {
  it('agrees with the rules the current surfaces apply, on every input', () => {
    let checked = 0
    for (const i of everyInput()) {
      const result = deriveToolAvailability(i)
      const expected = currentSurfaceRules(i)
      for (const action of ACTIONS) {
        if (result[action].available !== expected[action]) {
          throw new Error(
            `${action} on ${JSON.stringify(i)}: expected ${expected[action]}`,
          )
        }
      }
      // Without a Transform preview there is no Transform tool to offer.
      for (const action of TRANSFORM_ACTIONS) {
        if (result[action].available) {
          throw new Error(`${action} on ${JSON.stringify(i)}: no preview`)
        }
      }
      checked++
    }
    expect(checked).toBe(2 * 2 * 8 * 2 * 2 * 2 * 4 * 2 * 2 * 2 * 2 * 2)
  })

  it('moves no other action with what the Transform preview observes', () => {
    let checked = 0
    for (const i of everyTransformInput()) {
      const result = deriveToolAvailability(i)
      const unobserved = deriveToolAvailability({
        ...i,
        transformPreview: undefined,
      })
      for (const action of ACTIONS) {
        expect(result[action]).toEqual(unobserved[action])
      }
      // Without a Transform preview there is no Transform tool to offer.
      for (const action of TRANSFORM_ACTIONS) {
        expect(unobserved[action]).toEqual({ available: false, reason: null })
      }
      checked++
    }
    // No preview, then 4 observations without a frame to capture or 10
    // with one: only a loaded photo whose preview is held has one.
    expect(checked).toBe(2 * 8 * 2 * 2 * (5 + 5 + 11 + 5))
  })

  it('answers each Transform state the panels render, on both surfaces and executors alike', () => {
    const noFrame: TransformPreviewObservation = {
      canCapture: false,
      workerReady: false,
      captureFailed: false,
      current: false,
    }
    const ready: TransformPreviewObservation = {
      canCapture: true,
      workerReady: true,
      captureFailed: false,
      current: true,
    }
    const open = null
    // [state, facts, geometry, overlay, reset]; null is available.
    const cases: Array<
      [
        string,
        Partial<ToolAvailabilityInput>,
        RawReasonCode | null,
        RawReasonCode | null,
        RawReasonCode | null,
      ]
    > = [
      ['ready', { transformPreview: ready }, open, open, open],
      [
        'no source',
        { hasImage: false, status: 'idle', transformPreview: noFrame },
        'no-source',
        'no-source',
        open,
      ],
      [
        'no frame to capture',
        { transformPreview: noFrame },
        'transform-unavailable',
        'transform-unavailable',
        open,
      ],
      [
        'worker not ready',
        { transformPreview: { ...noFrame, canCapture: true } },
        'transform-pending',
        'transform-pending',
        open,
      ],
      [
        'capture failed',
        {
          transformPreview: { ...ready, captureFailed: true, current: false },
        },
        'transform-unavailable',
        'transform-unavailable',
        open,
      ],
      [
        'loading',
        { status: 'loading', transformPreview: ready },
        'source-loading',
        'source-loading',
        'source-loading',
      ],
      [
        'decoding',
        { status: 'decoding', transformPreview: ready },
        'preview-decoding',
        'preview-decoding',
        'preview-decoding',
      ],
      [
        'exporting',
        { status: 'exporting', transformPreview: ready },
        'export-running',
        'export-running',
        'export-running',
      ],
      [
        'released',
        {
          previewSuspended: true,
          transformPreview: { ...noFrame, workerReady: true },
        },
        'preview-released',
        'preview-released',
        'preview-released',
      ],
      [
        'warming',
        { status: 'warming', transformPreview: ready },
        open,
        open,
        open,
      ],
      [
        'processing',
        { status: 'processing', transformPreview: ready },
        open,
        open,
        open,
      ],
    ]
    const answer = (reason: RawReasonCode | null) =>
      reason ? { available: false, reason } : { available: true, reason: null }
    for (const surface of ['desktop', 'mobile'] as const) {
      for (const executor of ['webgpu', 'cpu'] as const) {
        for (const [state, facts, geometry, overlay, reset] of cases) {
          const result = deriveToolAvailability(
            input({ surface, executor, ...facts }),
          )
          expect(
            {
              state,
              geometry: result.transformGeometry,
              overlay: result.transformOverlay,
              reset: result.transformReset,
            },
            `${surface} ${executor} ${state}`,
          ).toEqual({
            state,
            geometry: answer(geometry),
            overlay: answer(overlay),
            reset: answer(reset),
          })
        }
      }
    }
  })

  it('keeps the decode-time difference: desktop edits while the preview decodes, mobile waits', () => {
    const decoding = { status: 'decoding' as const }
    const desktop = deriveToolAvailability(input(decoding))
    const mobile = deriveToolAvailability(
      input({ ...decoding, surface: 'mobile' }),
    )

    expect(desktop.edit).toEqual({ available: true, reason: null })
    expect(desktop.strength).toEqual({ available: true, reason: null })
    expect(desktop.lookChange).toEqual({ available: true, reason: null })
    expect(desktop.split).toEqual({ available: true, reason: null })
    expect(desktop.originalView).toEqual({ available: true, reason: null })

    for (const action of [
      'edit',
      'strength',
      'lookChange',
      'originalView',
      'split',
      'splitReset',
      'exportEntry',
    ] as const) {
      expect(mobile[action]).toEqual({
        available: false,
        reason: 'preview-decoding',
      })
    }
  })

  it('names the running stage as the reason a busy mobile surface waits', () => {
    expect(
      deriveToolAvailability(input({ surface: 'mobile', status: 'warming' }))
        .edit.reason,
    ).toBe('runtime-warming')
    expect(
      deriveToolAvailability(input({ surface: 'mobile', status: 'loading' }))
        .edit.reason,
    ).toBe('source-loading')
    expect(
      deriveToolAvailability(input({ surface: 'mobile', status: 'processing' }))
        .edit.reason,
    ).toBe('look-processing')
    expect(
      deriveToolAvailability(input({ surface: 'mobile', status: 'exporting' }))
        .edit.reason,
    ).toBe('export-running')
  })

  it('lets the CPU preview show the original but never the split', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      const gpu = deriveToolAvailability(input({ surface }))
      const cpu = deriveToolAvailability(input({ surface, executor: 'cpu' }))

      expect(gpu.originalView.available).toBe(true)
      expect(gpu.split.available).toBe(true)
      expect(gpu.splitReset.available).toBe(true)
      expect(cpu.originalView).toEqual({ available: true, reason: null })
      expect(cpu.split).toEqual({ available: false, reason: 'cpu-preview' })
      expect(cpu.splitReset).toEqual({
        available: false,
        reason: 'cpu-preview',
      })
      // The CPU preview changes nothing an edit or an export depends on.
      expect(availableActions(cpu)).toEqual(
        availableActions(gpu).filter(
          (action) => action !== 'split' && action !== 'splitReset',
        ),
      )
    }
  })

  it('compares a look that draws on the reference scene before a source, on both surfaces and executors', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      for (const executor of ['webgpu', 'cpu'] as const) {
        const empty: Partial<ToolAvailabilityInput> = {
          surface,
          hasImage: false,
          status: 'idle',
          executor,
        }
        const scene = deriveToolAvailability(input(empty))
        expect(scene.split).toEqual({ available: true, reason: null })
        // Its reset puts the reference split back at the centre.
        expect(scene.splitReset).toEqual({ available: true, reason: null })
        expect(scene.originalView).toEqual({ available: true, reason: null })

        // Without a look that draws there is nothing to compare.
        const none = deriveToolAvailability(
          input({
            ...empty,
            hasActiveLook: false,
            hasAppliedLook: false,
          } as const),
        )
        expect(none.split).toEqual({ available: false, reason: 'no-look' })
        expect(none.originalView).toEqual({
          available: false,
          reason: 'no-look',
        })
        const pending = deriveToolAvailability(
          input({ ...empty, hasAppliedLook: false }),
        )
        expect(pending.split).toEqual({
          available: false,
          reason: 'look-contract',
        })
      }
    }
  })

  it('stages a look before a source on both surfaces, and keeps only the desktop export block on screen', () => {
    const empty = { hasImage: false, status: 'idle' as const }
    expect(deriveToolAvailability(input(empty)).lookChange).toEqual({
      available: true,
      reason: null,
    })
    expect(deriveToolAvailability(input(empty)).edit).toEqual({
      available: false,
      reason: 'no-source',
    })
    // The desktop export block stays on screen: before a source it says
    // there is none, not that one is loading.
    const refusedEmpty = deriveToolAvailability(
      input({ ...empty, canExport: false, canPreviewExport: false }),
    )
    expect(refusedEmpty.fullExport).toEqual({
      available: false,
      reason: 'no-source',
    })
    expect(refusedEmpty.hqExport).toEqual({
      available: false,
      reason: 'no-source',
    })
    const mobile = deriveToolAvailability(
      input({ ...empty, surface: 'mobile' }),
    )
    expect(mobile.lookChange).toEqual({ available: true, reason: null })
    // A RAW loading on a phone leaves the look free to change; an export
    // would not.
    expect(
      deriveToolAvailability(
        input({ ...empty, surface: 'mobile', status: 'loading' }),
      ).lookChange,
    ).toEqual({ available: true, reason: null })
    expect(mobile.exportEntry).toEqual({
      available: false,
      reason: 'no-source',
    })
  })

  it('locks every edit while the preview is released, but keeps Export, delivery and Restore', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      for (const executor of ['webgpu', 'cpu'] as const) {
        const released = deriveToolAvailability(
          input({
            surface,
            executor,
            previewSuspended: true,
            hasExportResult: true,
            canPreviewExport: false,
          }),
        )
        for (const action of [
          'edit',
          'strength',
          'lookChange',
          'originalView',
          'split',
          'splitReset',
        ] as const) {
          expect(released[action]).toEqual({
            available: false,
            reason: 'preview-released',
          })
        }
        expect(released.exportEntry.available).toBe(true)
        expect(released.fullExport.available).toBe(true)
        expect(released.delivery.available).toBe(true)
        expect(released.restorePreview.available).toBe(true)
        // The workflow names why the HQ preview needs the preview back.
        expect(released.hqExport).toEqual({ available: false, reason: null })
      }
    }
  })

  it('keeps the export entry and the result while a released export still runs, and Restore waits', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      const running = deriveToolAvailability(
        input({
          surface,
          status: 'exporting',
          previewSuspended: true,
          canExport: false,
        }),
      )
      expect(running.exportEntry.available).toBe(true)
      expect(running.fullExport).toEqual({
        available: false,
        reason: 'export-running',
      })
      expect(running.restorePreview).toEqual({
        available: false,
        reason: 'export-running',
      })
      expect(running.edit).toEqual({
        available: false,
        reason: 'preview-released',
      })
    }
  })

  it('offers Restore only while the preview is released', () => {
    const live = deriveToolAvailability(input({ hasExportResult: true }))
    expect(live.restorePreview).toEqual({ available: false, reason: null })
    expect(live.delivery).toEqual({ available: true, reason: null })
    expect(deriveToolAvailability(input()).delivery).toEqual({
      available: false,
      reason: null,
    })
  })

  it('shows a committed Transform alone, and keeps full resolution while the HQ preview refuses', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      const committed = deriveToolAvailability(
        input({ surface, transformActive: true }),
      )
      expect(committed.originalView).toEqual({
        available: false,
        reason: 'transform-compare',
      })
      expect(committed.split).toEqual({
        available: false,
        reason: 'transform-compare',
      })
      expect(committed.splitReset).toEqual({
        available: false,
        reason: 'transform-compare',
      })
      expect(committed.edit.available).toBe(true)
      expect(committed.fullExport).toEqual({ available: true, reason: null })
      expect(committed.hqExport).toEqual({
        available: false,
        reason: 'transform-hq-export',
      })
    }
  })

  it('keeps the HDR preview views off while the Transform overlay covers the photo, guides alone included', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      const guides = deriveToolAvailability(
        input({ surface, transformOverlayShown: true }),
      )
      expect(guides.hdrPreview).toEqual({
        available: false,
        reason: 'transform-hdr-preview',
      })
      // The guides cover the photo without committing a geometry.
      expect(guides.originalView.available).toBe(true)
      expect(guides.hdrExport.available).toBe(true)
      expect(
        deriveToolAvailability(input({ surface })).hdrPreview.available,
      ).toBe(true)
    }
  })

  it('refuses both exports while Transform blocks export, naming the block', () => {
    const cases: Array<[TransformExportBlock, string]> = [
      ['pending', 'transform-pending'],
      ['invalid', 'transform-invalid'],
      ['unavailable', 'transform-unavailable'],
    ]
    for (const [block, reason] of cases) {
      const blocked = deriveToolAvailability(
        input({ transformExportBlock: block }),
      )
      expect(blocked.fullExport).toEqual({ available: false, reason })
      expect(blocked.hqExport).toEqual({
        available: false,
        reason: 'transform-hq-export',
      })
      expect(blocked.exportEntry.available).toBe(true)
      expect(blocked.edit.available).toBe(true)
    }
  })

  it('lets Transform name an export block only where the workflow has nothing earlier to say', () => {
    expect(
      deriveToolAvailability(
        input({
          transformExportBlock: 'pending',
          canExport: false,
          lookContractBlocksExport: true,
        }),
      ).fullExport,
    ).toEqual({ available: false, reason: 'transform-pending' })
    expect(
      deriveToolAvailability(
        input({ transformExportBlock: 'pending', canExport: false }),
      ).fullExport,
    ).toEqual({ available: false, reason: null })
    expect(
      deriveToolAvailability(input({ canExport: false })).fullExport,
    ).toEqual({ available: false, reason: null })
    expect(
      deriveToolAvailability(input({ canPreviewExport: false })).hqExport,
    ).toEqual({ available: false, reason: null })
  })

  it('says why strength is off without a look or its contract, after any edit lock', () => {
    for (const surface of ['desktop', 'mobile'] as const) {
      const none = { hasActiveLook: false, hasAppliedLook: false }
      expect(
        deriveToolAvailability(input({ surface, ...none })).strength,
      ).toEqual({ available: false, reason: 'no-look' })
      // A look waiting for its contract has no strength until it resolves.
      expect(
        deriveToolAvailability(input({ surface, hasAppliedLook: false }))
          .strength,
      ).toEqual({ available: false, reason: 'look-contract' })
      expect(
        deriveToolAvailability(
          input({ surface, hasAppliedLook: false, previewSuspended: true }),
        ).strength,
      ).toEqual({ available: false, reason: 'preview-released' })
    }
    expect(
      deriveToolAvailability(
        input({ hasActiveLook: false, hasAppliedLook: false, hasImage: false }),
      ).strength,
    ).toEqual({ available: false, reason: 'no-look' })
    expect(
      deriveToolAvailability(
        input({ surface: 'mobile', hasAppliedLook: false, hasImage: false }),
      ).strength,
    ).toEqual({ available: false, reason: 'look-contract' })
  })

  it("sets a look's strength before a source on both surfaces, where the reference render draws it", () => {
    const empty = {
      hasImage: false,
      status: 'idle' as const,
      hasAppliedLook: true,
    }
    expect(deriveToolAvailability(input(empty)).strength).toEqual({
      available: true,
      reason: null,
    })
    expect(deriveToolAvailability(input(empty)).edit).toEqual({
      available: false,
      reason: 'no-source',
    })
    expect(
      deriveToolAvailability(input({ ...empty, surface: 'mobile' })).strength,
    ).toEqual({ available: true, reason: null })
    expect(
      deriveToolAvailability(input({ ...empty, status: 'exporting' })).strength
        .available,
    ).toBe(false)
  })
})
