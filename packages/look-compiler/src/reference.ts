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

import type { LookTestSet } from './test-set'

/** Full-resolution export's SDR RGB codes, before JPEG encoding. */
export function renderLookReference(
  look: Look,
  intensity: number,
  testSet: LookTestSet,
) {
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
    width: testSet.identity.sample_count,
    rowBandRows: 1,
  })
  const rgb8 = processor.processFloatRows(
    new Float32Array(testSet.prophotoLinear),
    1,
  )
  return {
    look_sha256: lookSha256,
    test_set: testSet.identity,
    reference: {
      color_graph_fingerprint: fingerprint,
      intensity,
      rendition: 'sdr' as const,
    },
    rgb8,
  }
}
