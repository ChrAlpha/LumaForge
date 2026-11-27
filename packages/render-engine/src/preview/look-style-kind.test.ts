import { execFileSync } from 'node:child_process'
import process from 'node:process'

import { it } from 'vitest'

// Plain Node resolves both packages through their published entries and takes
// the look from JSON, as a JavaScript caller outside the TS unions can.
const CONSUMER = `
import assert from 'node:assert/strict'
import {
  generateIdentityLUT, NEUTRAL_USER_COLOR_INTENT, normalizeColorGraphIntent,
  normalizeLookSelection, resolveExportColorGraph, toLUTData,
} from '@lumaforge/luma-color-runtime'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'

const look = JSON.parse(process.argv[1])
const intent = { ...NEUTRAL_USER_COLOR_INTENT, ...look, intensity: 1 }
const error = { name: 'RangeError', message: 'unsupported-pipeline' }
for (const lut of [null, toLUTData(generateIdentityLUT(2))]) {
  const graph = resolveExportColorGraph({ ...intent, lut })
  assert.equal(graph.supported, false)
  assert.equal(graph.reason, 'unsupported-pipeline')
  assert.deepEqual(graph.steps, [])
  for (const variant of ['processed', 'neutral']) {
    assert.throws(() => resolvePreviewColorPlan({ intent, lut, variant }), error)
  }
}
const entry = { defaultIntensity: 1 }
if (Object.hasOwn(look, 'styleKind')) {
  assert.throws(() => normalizeLookSelection(look, entry), error)
  assert.throws(() => normalizeColorGraphIntent(intent, entry), error)
} else {
  assert.equal(normalizeLookSelection(look, entry).styleKind, 'none')
  assert.equal(normalizeColorGraphIntent(intent, entry).styleKind, 'none')
}
`

it.each([
  ['retired', { styleKind: 'builtin', builtinPreset: 'warm' }],
  ['unknown', { styleKind: 'future-look' }],
  ['null', { styleKind: null }],
  ['missing', {}],
])(
  'refuses a %s style kind at the published execution entries',
  (_label, look) => {
    execFileSync(
      process.execPath,
      ['--input-type=module', '--eval', CONSUMER, JSON.stringify(look)],
      {
        cwd: new URL('../..', import.meta.url),
      },
    )
  },
)
