import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'

import type { Translate } from '~/lib/i18n'
import type { LookAccess } from '~/lib/looks/look-access'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'

import { downloadLookExport } from '../../../services/look/look-export-download'
import type {
  LookLoadContext,
  LookNotification,
} from '../../../services/look/orchestrate-look-load'
import {
  chooseLookContract,
  clearActiveLook,
  exportLibraryLook,
  keepActiveLook,
  loadLookFile,
  loadOnlineLook,
  openLibraryLook,
  removeLibraryLook,
} from '../../../services/look/orchestrate-look-load'
import { computeIntensityChange } from '../../../services/look/orchestrate-params-update'
import {
  rawWorkflowStore,
  useActiveLookValue,
} from '../../../state/workflow.atoms'
import { useLatestTranslate } from '../../useLatestTranslate'
import { useRawAdjustmentActions } from './useRawAdjustmentActions'

type UseRawLookStageInput = {
  looks: LookAccess
  scheduleToast: (notify: () => void) => void
  invalidateExportGraph: () => void
  canApplyLoadedLut: () => boolean
}

/**
 * Builds a look outcome's toast in the locale current when the load or choice
 * reports it. A reader's own message, a look's title and a profile id are
 * shown as given.
 */
function lookToast(notification: LookNotification, t: Translate): () => void {
  switch (notification.kind) {
    case 'loaded': {
      const title = t('raw.look.toast.loaded', { title: notification.title })
      const description = t('raw.look.toast.grid', {
        size: notification.gridSize,
      })
      return () => toast.success(title, { description })
    }
    case 'unsupported-format': {
      const title = t('raw.look.toast.unsupportedFormat')
      const description = t('raw.look.toast.unsupportedFormatDescription')
      return () => toast.error(title, { description })
    }
    case 'load-failed': {
      const title = t('raw.look.toast.loadFailed')
      const description =
        notification.message ?? t('raw.look.toast.loadFallback')
      return () => toast.error(title, { description })
    }
    case 'unsupported-contract': {
      const title = t('raw.look.toast.loadFailed')
      const description = t('raw.look.toast.unsupportedContract')
      return () => toast.error(title, { description })
    }
    case 'no-lut': {
      const title = t('raw.look.toast.noLut')
      return () => toast.error(title)
    }
    case 'incomplete-contract': {
      const title = t('raw.look.toast.incompleteContract')
      const description = notification.profileId
      return () => toast.error(title, { description })
    }
    case 'kept': {
      const title = t('raw.look.toast.kept', { title: notification.title })
      return () => toast.success(title)
    }
    case 'library-unavailable': {
      const title = t('raw.look.toast.libraryUnavailable')
      return () => toast.error(title)
    }
    case 'quota-exceeded': {
      const title = t('raw.look.toast.quotaExceeded')
      return () => toast.error(title)
    }
  }
}

export function useRawLookStage({
  looks,
  scheduleToast,
  invalidateExportGraph,
  canApplyLoadedLut,
}: UseRawLookStageInput) {
  const activeLook = useActiveLookValue()

  const t = useLatestTranslate()
  // A load decides what to report as it applies; the toast itself waits for
  // the scheduled post-commit task.
  const notify = useCallback(
    (notification: LookNotification) => {
      scheduleToast(lookToast(notification, t))
    },
    [scheduleToast, t],
  )

  const sequenceRef = useRef(0)
  // Loads, choices, Keep and clears read and write the active look in the
  // store, so one landing before this hook rerenders is what the next one
  // sees, and only the newest request lands.
  const lookCtx = useMemo<LookLoadContext>(
    () => ({
      store: rawWorkflowStore,
      looks,
      sequence: sequenceRef,
      services: { notify, invalidateExportGraph, canApplyLoadedLut },
    }),
    [canApplyLoadedLut, invalidateExportGraph, looks, notify],
  )

  const fileLoadRef = useRef<AbortController | null>(null)
  const cancelLUTFileLoad = useCallback(() => {
    fileLoadRef.current?.abort()
    fileLoadRef.current = null
  }, [])
  // A local pick belongs to the workflow that started it: one still reading
  // or resolving when the workflow unmounts never lands on the look the
  // store keeps for a return to /raw.
  useEffect(() => cancelLUTFileLoad, [cancelLUTFileLoad])
  // The newest local pick wins: a file still reading or resolving is dropped.
  const loadLUT = useCallback(
    async (file: File) => {
      fileLoadRef.current?.abort()
      const controller = new AbortController()
      fileLoadRef.current = controller
      try {
        return await loadLookFile(file, lookCtx, {
          signal: controller.signal,
        })
      } finally {
        if (fileLoadRef.current === controller) fileLoadRef.current = null
      }
    },
    [lookCtx],
  )

  const loadOnlineLUT = useCallback(
    (
      entry: ResolvedOnlineLUTEntry,
      options?: {
        signal?: AbortSignal
        onProgress?: (receivedBytes: number, totalBytes?: number) => void
      },
    ) => loadOnlineLook(entry, options, lookCtx),
    [lookCtx],
  )

  // A contract tried on the active look; Keep stores it.
  const tryLookContract = useCallback(
    (profile: LUTColorProfile | string) =>
      void chooseLookContract(profile, lookCtx),
    [lookCtx],
  )

  // The mobile deck has no Keep: a choice there confirms a file look in the
  // library at once and stays a trial for an online entry.
  const selectLUTProfile = useCallback(
    async (profile: LUTColorProfile | string) => {
      const landed = await chooseLookContract(profile, lookCtx)
      if (landed && rawWorkflowStore.getActiveLook()?.origin === 'file')
        await keepActiveLook(lookCtx, { announce: false })
    },
    [lookCtx],
  )

  const keepLook = useCallback(() => void keepActiveLook(lookCtx), [lookCtx])
  const openLook = useCallback(
    (lookSha256: string) => openLibraryLook(lookSha256, lookCtx),
    [lookCtx],
  )
  const removeLook = useCallback(
    (lookSha256: string) => removeLibraryLook(lookSha256, lookCtx),
    [lookCtx],
  )
  const exportLook = useCallback(
    async (lookSha256: string) => {
      const exported = await exportLibraryLook(lookSha256, lookCtx)
      if (exported) downloadLookExport(exported)
    },
    [lookCtx],
  )

  // Strength is part of the color intent, written through an updater the
  // store applies synchronously, so a scrub step sees the intent as it is
  // when it fires. Without a look there is no strength to set: the intent
  // keeps the default. The amount is stored as given (0..1), never snapped
  // to a detent.
  const setIntensity = useCallback(
    (value: number) => {
      if (!rawWorkflowStore.getActiveLook()) return
      let shouldInvalidateExportGraph = false
      rawWorkflowStore.setColorIntent((prev) => {
        const change = computeIntensityChange(prev, value)
        shouldInvalidateExportGraph = change.shouldInvalidateExportGraph
        return change.params
      })
      if (shouldInvalidateExportGraph) invalidateExportGraph()
    },
    [invalidateExportGraph],
  )

  const clearLUT = useCallback(() => {
    clearActiveLook(lookCtx)
    const message = t('raw.look.toast.cleared')
    scheduleToast(() => toast.info(message))
  }, [lookCtx, scheduleToast, t])

  const adjustmentActions = useRawAdjustmentActions(invalidateExportGraph)

  return {
    activeLook,
    currentLutName: activeLook?.title ?? null,
    loadLUT,
    cancelLUTFileLoad,
    loadOnlineLUT,
    selectLUTProfile,
    tryLookContract,
    keepLook,
    openLook,
    removeLook,
    exportLook,
    setIntensity,
    clearLUT,
    ...adjustmentActions,
  }
}
