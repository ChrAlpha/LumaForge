import type { Look } from '@lumaforge/luma-color-runtime'
import {
  createRowBandProcessor,
  LOOK_INTENSITY_BOUNDS,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
} from '@lumaforge/luma-color-runtime'
import {
  colorGraphIdentity,
  lookSha256FromDescriptor,
} from '@lumaforge/render-engine/manifest'

import { referenceRows, testSetIdentity } from './test-set'

export type LookReference = ReturnType<typeof renderLookReference>

/** The export graph's continuous encoded SDR signal on the fixed set. Each render owns its band. */
export function renderLookReference(look: Look, intensity: number) {
  if (
    !Number.isFinite(intensity) ||
    intensity < LOOK_INTENSITY_BOUNDS.min ||
    intensity > LOOK_INTENSITY_BOUNDS.max
  )
    throw new RangeError('Look intensity is outside its bounds.')
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    look,
    intensity,
  })
  if (!graph.supported) throw new Error(graph.message)
  const { fingerprint, descriptor } = colorGraphIdentity(graph)
  const lookSha256 = lookSha256FromDescriptor(descriptor)
  if (!lookSha256) throw new Error('A fidelity reference requires a look.')
  const processor = createRowBandProcessor({
    graph,
    width: testSetIdentity.sample_count,
    rowBandRows: 1,
    output: 'srgb-f64',
  })
  const encodedSrgb = processor.processFloatRows(referenceRows(), 1)
  return {
    look_sha256: lookSha256,
    test_set: testSetIdentity,
    reference: {
      color_graph_fingerprint: fingerprint,
      intensity,
      rendition: 'sdr' as const,
    },
    encodedSrgb,
  }
}
