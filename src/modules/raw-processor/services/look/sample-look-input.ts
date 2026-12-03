import type {
  ColorGraphIntent,
  Look,
  RecipeRgb,
} from '@lumaforge/luma-color-runtime'
import { readLookInput } from '@lumaforge/luma-color-runtime'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'

import type { DecodedImage } from '~/lib/raw/decoder'

/** Frame pixels on each side of a pick: a 5x5 patch, which a single noisy pixel cannot sway. */
const PICK_RADIUS = 2
const UINT16_MAX = 65535

/**
 * What a display-sRGB look receives at a point of the decoded frame (`u`,
 * `v` in [0, 1] across and down it) under the page's edits: the scene-linear
 * average of the patch around the point, through the graph the previews
 * draw, as the look's table sampler reads it. A recipe's source color is
 * this. Null outside the frame.
 */
export function sampleLookInput({
  image,
  u,
  v,
  intent,
  look,
}: {
  image: DecodedImage
  u: number
  v: number
  intent: ColorGraphIntent
  look: Look
}): RecipeRgb | null {
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null
  const { width, height, data } = image
  const cx = Math.min(width - 1, Math.floor(u * width))
  const cy = Math.min(height - 1, Math.floor(v * height))
  const sum = [0, 0, 0]
  let count = 0
  for (
    let y = Math.max(0, cy - PICK_RADIUS);
    y <= Math.min(height - 1, cy + PICK_RADIUS);
    y++
  ) {
    for (
      let x = Math.max(0, cx - PICK_RADIUS);
      x <= Math.min(width - 1, cx + PICK_RADIUS);
      x++
    ) {
      const at = (y * width + x) * 3
      sum[0] += data[at]
      sum[1] += data[at + 1]
      sum[2] += data[at + 2]
      count++
    }
  }
  const scene = Float32Array.from(sum, (total) => total / count / UINT16_MAX)
  // Strength mixes after the look's input, so the full look reads the same.
  const { graph } = resolvePreviewColorPlan({
    intent: { ...intent, intensity: 1 },
    look,
    rawRenderExposure: image.renderExposure,
  })
  const [r, g, b] = readLookInput(graph, scene)
  return [r, g, b]
}
