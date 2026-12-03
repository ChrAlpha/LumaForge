import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'

import type { Translate } from '~/lib/i18n'
import type { LookAccess } from '~/lib/looks/look-access'
import {
  compileLookInWorker,
  verifyFileInWorker,
} from '~/lib/looks/look-compile-client'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'

import type {
  CompiledOutcome,
  CompileOrder,
} from '../../../services/look/compile-look'
import {
  compileKeptLook,
  takeCompiledArtifact,
  writeCompiledToCard,
} from '../../../services/look/compile-look'
import {
  downloadCompiledArtifact,
  downloadLookExport,
} from '../../../services/look/look-export-download'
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
  tryRecipe,
} from '../../../services/look/orchestrate-look-load'
import { computeIntensityChange } from '../../../services/look/orchestrate-params-update'
import type { RecipeDraft } from '../../../services/look/recipe-draft'
import { newRecipeDraft } from '../../../services/look/recipe-draft'
import { createRecipeEditQueue } from '../../../services/look/recipe-edit-queue'
import type { VerifyOrder } from '../../../services/look/verify-look-file'
import { verifyFileAgainstKeptLook } from '../../../services/look/verify-look-file'
import { setLookSettling } from '../../../state/look-settling.atoms'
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
  canChangeLook: () => boolean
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
      const description = notification.compiledLookStays
        ? t('raw.look.toast.compiledLookStays')
        : undefined
      return () => toast.success(title, { description })
    }
    case 'already-kept': {
      const title = t('raw.look.toast.alreadyKept')
      const description = notification.title
        ? t('raw.look.toast.alreadyKeptAs', { title: notification.title })
        : undefined
      return () => toast.info(title, { description })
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
  canChangeLook,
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
      services: { notify, invalidateExportGraph, canChangeLook },
    }),
    [canChangeLook, invalidateExportGraph, looks, notify],
  )

  const fileLoadRef = useRef<AbortController | null>(null)
  const cancelLookFileLoad = useCallback(() => {
    fileLoadRef.current?.abort()
    fileLoadRef.current = null
  }, [])
  // A local pick belongs to the workflow that started it: one still reading
  // or resolving when the workflow unmounts never lands on the look the
  // store keeps for a return to /raw.
  useEffect(() => cancelLookFileLoad, [cancelLookFileLoad])
  // The newest local pick wins: a file still reading or resolving is dropped.
  const loadLook = useCallback(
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

  const loadOnlineEntry = useCallback(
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

  // A recipe the page authors lands as a trial, as a contract choice does;
  // Keep stores it. A fresh one is named in the page's language.
  const startRecipe = useCallback(
    () =>
      tryRecipe(newRecipeDraft(t('raw.look.recipe.newTitle')), true, lookCtx),
    [lookCtx, t],
  )
  // Recipe edits and Keep take their place in the request order as the
  // user makes them and run one at a time: Keep waits while an edit
  // resolves, and an edit made while Keep stores edits what it left.
  const recipeEdits = useMemo(
    () =>
      createRecipeEditQueue(
        {
          edit: (draft, turn) => tryRecipe(draft, false, lookCtx, turn),
          keep: (turn) => keepActiveLook(lookCtx, turn),
        },
        sequenceRef,
        setLookSettling,
      ),
    [lookCtx],
  )
  const editRecipe = useCallback(
    (draft: RecipeDraft) => recipeEdits.edit(draft),
    [recipeEdits],
  )
  const keepLook = useCallback(() => void recipeEdits.keep(), [recipeEdits])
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
  // A compile runs on a worker of its own and changes no look: the page
  // keeps drawing while it measures.
  const compileLook = useCallback(
    (order: CompileOrder, signal?: AbortSignal) =>
      compileKeptLook(order, { looks, compile: compileLookInWorker }, signal),
    [looks],
  )
  const takeCompiled = useCallback(
    (outcome: CompiledOutcome) =>
      takeCompiledArtifact(outcome, { looks }, downloadCompiledArtifact),
    [looks],
  )
  const writeCompiled = useCallback(
    (outcome: CompiledOutcome) => writeCompiledToCard(outcome, { looks }),
    [looks],
  )
  const verifyFile = useCallback(
    (order: VerifyOrder, signal?: AbortSignal) =>
      verifyFileAgainstKeptLook(
        order,
        { looks, verify: verifyFileInWorker },
        signal,
      ),
    [looks],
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

  // Clear also drops a look still on its way; it says so only when it
  // took one off the page.
  const clearLook = useCallback(() => {
    const cleared = rawWorkflowStore.getActiveLook() !== null
    clearActiveLook(lookCtx)
    if (!cleared) return
    const message = t('raw.look.toast.cleared')
    scheduleToast(() => toast.info(message))
  }, [lookCtx, scheduleToast, t])

  const adjustmentActions = useRawAdjustmentActions(invalidateExportGraph)

  return {
    activeLook,
    loadLook,
    cancelLookFileLoad,
    loadOnlineEntry,
    tryLookContract,
    keepLook,
    openLook,
    removeLook,
    exportLook,
    compileLook,
    takeCompiled,
    writeCompiledToCard: writeCompiled,
    verifyFile,
    startRecipe,
    editRecipe,
    setIntensity,
    clearLook,
    ...adjustmentActions,
  }
}
