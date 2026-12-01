import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { act, cleanup, renderHook } from '@testing-library/react'
import i18n from 'i18next'
import type { ComponentType, PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '~/lib/i18n'
import type { LookAccess } from '~/lib/looks/look-access'
import { createLookEngine } from '~/lib/looks/look-engine'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'
import { fetchVerifiedCubeAsset } from '~/lib/profiles/fetch'

import type { ActiveLook } from '../../../model/active-look'
import { DEFAULT_LOOK_INTENSITY } from '../../../services/look/look-strength'
import type { LookLoadOutcome } from '../../../services/look/orchestrate-look-load'
import {
  getCurrentSession,
  setCurrentSession,
} from '../../../state/session.atoms'
import {
  getActiveLook,
  getProcessingParams,
  setActiveLook,
  setProcessingParams,
} from '../../../state/workflow.atoms'
import {
  createDeferredTestCubeFile,
  createTestCube,
  createTestCubeFile,
  createTestSession,
  testActiveLook,
} from '../../../test-support/builders'
import { useRawLookStage } from './useRawLookStage'

vi.mock('~/lib/profiles/fetch', () => ({
  createBrowserOnlineProfileCache: vi.fn(() => ({})),
  fetchVerifiedCubeAsset: vi.fn(),
  fetchCachedBytesWithLimit: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

vi.mock('sonner', () => toastMock)

// The stage reads and writes the active look and the intent in the
// production store; a mounted hook would rerender on the reset, so it
// unmounts first.
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchVerifiedCubeAsset).mockReset()
  setCurrentSession(null)
  setActiveLook(null)
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  setCurrentSession(null)
  setActiveLook(null)
})

const baseIntent: ColorGraphIntent = Object.freeze({
  ...NEUTRAL_USER_COLOR_INTENT,
  intensity: DEFAULT_LOOK_INTENSITY,
})

function cubeDownload(title = 'Online Look') {
  const bytes = new TextEncoder().encode(createTestCube(title))
  return { bytes, sha256: null }
}

const onlineEntry: ResolvedOnlineLUTEntry = {
  id: 'online-look',
  title: 'Online Look',
  sourceUrl: 'https://example.com/online-look.json',
  sourceType: 'catalog-entry',
  trustedContract: { role: 'display-look', inputProfile: 'display-srgb' },
  catalogUrl: 'https://example.com/catalog.json',
  version: '1.0.0',
  license: 'CC0-1.0',
  cube: {
    url: 'https://example.com/online-look.cube',
    sha256: 'a'.repeat(64),
    bytes: 64,
  },
  tags: [],
}

/**
 * Seeds the production store and renders the stage once, never again:
 * `actions` keep that render's callbacks, like ones captured before React
 * commits concurrent updates. Looks resolve through the ingest rules in this
 * thread, with no library. Each export invalidation records the look and
 * strength the store held when it ran; scheduled toasts wait for
 * `runScheduled`.
 */
function renderLookStage({
  look = null,
  params = baseIntent,
  wrapper,
}: {
  look?: ActiveLook | null
  params?: ColorGraphIntent
  wrapper?: ComponentType<PropsWithChildren>
} = {}) {
  setActiveLook(look)
  setProcessingParams(params)
  const looks: LookAccess = {
    engine: createLookEngine(),
    access: () => Promise.resolve({ kind: 'unavailable' as const }),
    library: () => Promise.resolve(null),
  }
  const invalidations: Array<{ intensity: number; look: string | null }> = []
  const invalidateExportGraph = vi.fn(() => {
    invalidations.push({
      intensity: getProcessingParams().intensity,
      look: getActiveLook()?.title ?? null,
    })
  })
  const scheduled: Array<() => void> = []
  const scheduleToast = vi.fn((show: () => void) => {
    scheduled.push(show)
  })

  const { result, unmount } = renderHook(
    () =>
      useRawLookStage({
        looks,
        scheduleToast,
        invalidateExportGraph,
        canChangeLook: () => true,
      }),
    { wrapper },
  )

  return {
    actions: result.current,
    unmount,
    invalidations,
    scheduleToast,
    runScheduled() {
      for (const show of scheduled.splice(0)) show()
    },
  }
}

type LookStageHarness = ReturnType<typeof renderLookStage>
type LookStage = LookStageHarness['actions']

describe('useRawLookStage', () => {
  describe('strength', () => {
    it('sets the strength of the active look in the color intent, once per change', () => {
      const harness = renderLookStage({ look: testActiveLook() })

      act(() => harness.actions.setIntensity(0.37))
      act(() => harness.actions.setIntensity(0.37))

      expect(getProcessingParams().intensity).toBe(0.37)
      expect(harness.invalidations).toEqual([
        { intensity: 0.37, look: 'Test Look' },
      ])
    })

    it('leaves the default strength alone while no look is active', () => {
      const harness = renderLookStage()

      act(() => harness.actions.setIntensity(0.37))

      expect(getProcessingParams().intensity).toBe(DEFAULT_LOOK_INTENSITY)
      expect(harness.invalidations).toEqual([])
    })

    it('reads the active look when it fires, not when it rendered', () => {
      const harness = renderLookStage()
      setActiveLook(testActiveLook())

      act(() => harness.actions.setIntensity(0.62))

      expect(getProcessingParams().intensity).toBe(0.62)
    })

    it('clears the look and returns the strength to the default', () => {
      const harness = renderLookStage({
        look: testActiveLook(),
        params: { ...baseIntent, intensity: 0.37 },
      })

      act(() => harness.actions.clearLook())

      expect(getActiveLook()).toBeNull()
      expect(getProcessingParams().intensity).toBe(DEFAULT_LOOK_INTENSITY)
      expect(harness.invalidations).toEqual([
        { intensity: DEFAULT_LOOK_INTENSITY, look: null },
      ])
    })
  })

  describe('local picks', () => {
    it('applies only the newest of two overlapping picks', async () => {
      const harness = renderLookStage()
      const slow = createDeferredTestCubeFile('Slow Look', 'slow.cube')
      let slowLoad!: Promise<LookLoadOutcome>
      act(() => {
        slowLoad = harness.actions.loadLook(slow.file)
      })

      await act(async () => {
        await expect(
          harness.actions.loadLook(
            createTestCubeFile('Quick Look', 'quick.cube'),
          ),
        ).resolves.toBe('loaded')
      })
      await act(async () => {
        slow.finishRead()
        await expect(slowLoad).resolves.toBe('aborted')
      })

      expect(getActiveLook()?.title).toBe('Quick Look')
    })

    it.each<[string, (harness: LookStageHarness) => void]>([
      [
        'the stage cancels it',
        (harness) => harness.actions.cancelLookFileLoad(),
      ],
      // The store keeps the look for a return to /raw.
      ['the stage unmounts', (harness) => harness.unmount()],
    ])('drops a pick still reading when %s', async (_, drop) => {
      const harness = renderLookStage()
      const pick = createDeferredTestCubeFile('Dropped Look', 'dropped.cube')
      let load!: Promise<LookLoadOutcome>
      act(() => {
        load = harness.actions.loadLook(pick.file)
      })

      drop(harness)
      await act(async () => {
        pick.finishRead()
        await expect(load).resolves.toBe('aborted')
      })

      expect(getActiveLook()).toBeNull()
      expect(harness.invalidations).toEqual([])
      expect(harness.scheduleToast).not.toHaveBeenCalled()
    })

    it('lands on the page whatever photo opened while it was reading', async () => {
      setCurrentSession(createTestSession({ id: 'first' }))
      const harness = renderLookStage()
      const pick = createDeferredTestCubeFile('Client Look', 'client.cube')
      let load!: Promise<LookLoadOutcome>
      act(() => {
        load = harness.actions.loadLook(pick.file)
      })
      const replacement = createTestSession({ id: 'replacement' })
      setCurrentSession(replacement)

      await act(async () => {
        pick.finishRead()
        await expect(load).resolves.toBe('loaded')
      })

      expect(getActiveLook()?.title).toBe('Client Look')
      expect(getCurrentSession()).toBe(replacement)
    })
  })

  describe('notifications', () => {
    function shownToasts() {
      return (['success', 'error', 'info'] as const).flatMap((kind) =>
        toastMock.toast[kind].mock.calls.map((args) => [kind, ...args]),
      )
    }

    it.each<{
      name: string
      look?: boolean
      run: (stage: LookStage) => unknown
      shown: unknown[]
    }>([
      {
        name: 'a loaded look by title and grid',
        run: (stage) =>
          stage.loadLook(createTestCubeFile('Client Look', 'look.cube')),
        shown: [
          'success',
          'Loaded look: Client Look',
          { description: '17³ grid' },
        ],
      },
      {
        name: 'an unsupported file format',
        run: (stage) => stage.loadLook(new File(['not a lut'], 'look.txt')),
        shown: [
          'error',
          'Unsupported look file',
          {
            description:
              'Use a .cube LUT, a Camera Raw .xmp profile or a .json recipe',
          },
        ],
      },
      {
        name: 'a parser failure with its detail',
        run: (stage) =>
          stage.loadLook(
            new File(
              ['TITLE "Broken"\nLUT_3D_SIZE 17\n0 0 0\n'],
              'broken.cube',
            ),
          ),
        shown: [
          'error',
          'Failed to load the look',
          {
            description:
              'Failed to parse broken.cube: Invalid .cube file: expected 4913 entries, got 1',
          },
        ],
      },
      {
        name: 'a failure that carried no message of its own',
        run: (stage) => {
          vi.mocked(fetchVerifiedCubeAsset).mockRejectedValue('socket closed')
          return stage.loadOnlineEntry(onlineEntry)
        },
        shown: [
          'error',
          'Failed to load the look',
          { description: 'The look could not be read' },
        ],
      },
      {
        name: 'a catalog contract that does not apply',
        run: (stage) => {
          vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue(cubeDownload())
          return stage.loadOnlineEntry({
            ...onlineEntry,
            trustedContract: {
              role: 'combined-look-output',
              inputProfile: 'panasonic-vgamut-vlog',
            },
          })
        },
        shown: [
          'error',
          'Failed to load the look',
          { description: 'Unsupported look color contract.' },
        ],
      },
      {
        name: 'an incomplete contract choice by the profile it named',
        look: true,
        run: (stage) => stage.selectLUTProfile('not-a-profile'),
        shown: [
          'error',
          'Incomplete look contract',
          { description: 'not-a-profile' },
        ],
      },
      {
        name: 'a contract choice made with no look',
        run: (stage) => stage.selectLUTProfile('display-srgb'),
        shown: ['error', 'No look loaded'],
      },
      {
        name: 'a cleared look',
        look: true,
        run: (stage) => stage.clearLook(),
        shown: ['info', 'Look cleared'],
      },
    ])(
      'reports $name only when its scheduled task runs',
      async ({ look, run, shown }) => {
        const harness = renderLookStage({
          look: look ? testActiveLook() : null,
        })

        await act(async () => {
          await run(harness.actions)
        })

        expect(harness.scheduleToast).toHaveBeenCalledTimes(1)
        expect(shownToasts()).toEqual([])
        harness.runScheduled()
        expect(shownToasts()).toEqual([shown])
      },
    )

    it('reports nothing when an online look fails after its request was aborted', async () => {
      const download = Promise.withResolvers<ReturnType<typeof cubeDownload>>()
      vi.mocked(fetchVerifiedCubeAsset).mockReturnValue(download.promise)
      const harness = renderLookStage()
      const controller = new AbortController()
      let load!: Promise<LookLoadOutcome>
      act(() => {
        load = harness.actions.loadOnlineEntry(onlineEntry, {
          signal: controller.signal,
        })
      })

      controller.abort()
      await act(async () => {
        download.reject(new Error('network down'))
        await expect(load).resolves.toBe('aborted')
      })

      expect(harness.scheduleToast).not.toHaveBeenCalled()
    })

    describe('in the current locale', () => {
      afterEach(async () => {
        localStorage.clear()
        await act(() => i18n.changeLanguage('en'))
      })

      it('uses the locale current when a download lands, not when it began', async () => {
        const download =
          Promise.withResolvers<ReturnType<typeof cubeDownload>>()
        vi.mocked(fetchVerifiedCubeAsset).mockReturnValue(download.promise)
        await act(() => i18n.changeLanguage('en'))
        const harness = renderLookStage({ wrapper: I18nProvider })
        let load!: Promise<LookLoadOutcome>
        act(() => {
          load = harness.actions.loadOnlineEntry(onlineEntry)
        })

        // The language menu switches while the look downloads.
        localStorage.setItem('lumaforge.locale', 'zh-CN')
        await act(() => i18n.changeLanguage('zh-CN'))
        await act(async () => {
          download.resolve(cubeDownload())
          await expect(load).resolves.toBe('loaded')
        })

        harness.runScheduled()
        expect(shownToasts()).toEqual([
          ['success', '已载入风格：Online Look', { description: '17³ 网格' }],
        ])
      })
    })
  })
})
