import type {
  ColorGraphIntent,
  Look,
  RawRenderExposure,
  SupportedExportColorGraphDescriptor,
} from '@lumaforge/luma-color-runtime'
import {
  NEUTRAL_USER_COLOR_INTENT,
  pickUserColorIntent,
  resolveExportColorGraph,
  validateLook,
} from '@lumaforge/luma-color-runtime'

import type { CpuPreviewVariant } from './worker-bridge/protocol'

export interface ResolvePreviewColorPlanInput {
  intent: ColorGraphIntent
  look: Look | null
  rawRenderExposure?: RawRenderExposure
  variant?: CpuPreviewVariant
}

export interface PreviewColorPlan {
  variant: CpuPreviewVariant
  effectiveIntent: ColorGraphIntent
  look: Look | null
  graph: SupportedExportColorGraphDescriptor
}

/** The original drops all user edits. The processed picture draws the confirmed look over them. */
export function resolvePreviewColorPlan({
  intent,
  look,
  rawRenderExposure,
  variant = 'processed',
}: ResolvePreviewColorPlanInput): PreviewColorPlan {
  if (variant === 'neutral' && look !== null) {
    const [issue] = validateLook(look)
    if (issue)
      throw new RangeError('unsupported-pipeline', { cause: issue.message })
  }
  const drawn = variant === 'neutral' ? null : look
  const effectiveIntent = {
    ...(variant === 'neutral'
      ? NEUTRAL_USER_COLOR_INTENT
      : pickUserColorIntent(intent)),
    intensity: drawn ? intent.intensity : 0,
  }
  const graph = resolveExportColorGraph({
    ...effectiveIntent,
    look: drawn,
    rawRenderExposure,
  })
  if (!graph.supported)
    throw new RangeError(graph.reason, { cause: graph.message })
  return { variant, effectiveIntent, look: drawn, graph }
}
