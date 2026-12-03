import {
  createRecipeLook,
  NEUTRAL_USER_COLOR_INTENT,
  readLookInput,
} from '@lumaforge/luma-color-runtime'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'
import { describe, expect, it } from 'vitest'

import { createTestDecodedImage } from '../../test-support/builders'
import { sampleLookInput } from './sample-look-input'

const recipe = createRecipeLook({ controlPoints: [] })
if (!recipe.ok) throw new Error(recipe.issues[0].message)
const { look } = recipe
const intent = {
  ...NEUTRAL_USER_COLOR_INTENT,
  userExposureEv: 0.5,
  intensity: 0.4,
}

/** A 10x10 frame of one scene color, with `bright` at (4, 4). */
function frame(color: number[], bright?: number[]) {
  const image = createTestDecodedImage({ width: 10, height: 10 })
  for (let at = 0; at < image.data.length; at += 3) image.data.set(color, at)
  if (bright) image.data.set(bright, (4 * 10 + 4) * 3)
  return image
}

/** What the look reads for a scene color, as the executor computes it. */
function lookInput(scene: number[]) {
  const { graph } = resolvePreviewColorPlan({
    intent: { ...intent, intensity: 1 },
    look,
    rawRenderExposure: { ev: 0, multiplier: 1, source: 'identity' },
  })
  return Array.from(readLookInput(graph, Float32Array.from(scene)))
}

describe('a pick on the frame', () => {
  it("reads what the look receives there under the page's edits, whatever its strength", () => {
    const color = [8000, 12000, 20000]
    const picked = sampleLookInput({
      image: frame(color),
      u: 0.5,
      v: 0.5,
      intent,
      look,
    })
    expect(picked).toEqual(lookInput(color.map((value) => value / 65535)))
  })

  it('averages the 5x5 patch around the point in scene light', () => {
    const picked = sampleLookInput({
      image: frame([10000, 10000, 10000], [35000, 10000, 10000]),
      u: 0.45,
      v: 0.45,
      intent,
      look,
    })
    // One pixel of the 25 is 25000 brighter in red.
    expect(picked).toEqual(
      lookInput([11000 / 65535, 10000 / 65535, 10000 / 65535]),
    )
  })

  it('reads the patch the frame holds at its edges, and nothing outside it', () => {
    expect(
      sampleLookInput({
        image: frame([10000, 10000, 10000]),
        u: 1,
        v: 0,
        intent,
        look,
      }),
    ).toEqual(lookInput([10000 / 65535, 10000 / 65535, 10000 / 65535]))
    expect(
      sampleLookInput({
        image: frame([1, 1, 1]),
        u: 1.01,
        v: 0.5,
        intent,
        look,
      }),
    ).toBeNull()
  })
})
