import { execFileSync } from 'node:child_process'
import process from 'node:process'

import { it } from 'vitest'

// Plain Node resolves both packages through their published entries and takes
// the look from JSON, as a JavaScript caller outside the TS unions can.
const CONSUMER = `
import assert from 'node:assert/strict'
import { createTableLook, generateIdentityLUT, NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'

const table = generateIdentityLUT(17)
const selection = JSON.parse(process.argv[1])
const result = createTableLook(table, selection)
assert.equal(result.ok, false)
const intent = { ...NEUTRAL_USER_COLOR_INTENT, userContrast: 23, intensity: 1 }
const plan = resolvePreviewColorPlan({ intent, look: null })
assert.equal(plan.look, null)
assert.equal(plan.effectiveIntent.userContrast, 23)
assert.equal(plan.graph.steps.some(s => s.kind === 'lut3d'), false)
`

it.each([
  { role: 'missing' },
  { role: 'technical-output', inputProfile: 'display-srgb' },
])('refuses an invalid declaration at the published entry', (selection) => {
  execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', CONSUMER, JSON.stringify(selection)],
    { cwd: new URL('../..', import.meta.url) },
  )
})
