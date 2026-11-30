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

it('refuses malformed and subsequently mutated looks at every published graph entry', () => {
  const consumer = `
import assert from 'node:assert/strict'
import { createTableLook, generateIdentityLUT, NEUTRAL_USER_COLOR_INTENT, parseCubeLUT, resolveExportColorGraph, validateLook } from '@lumaforge/luma-color-runtime'
import { resolvePreviewColorPlan } from '@lumaforge/render-engine/preview'
const table = generateIdentityLUT(17)
const {look} = createTableLook(table, { role: 'display-look', inputProfile: 'display-srgb' })
const intent = { ...NEUTRAL_USER_COLOR_INTENT, intensity: 0 }
function refused(value) {
  assert.ok(validateLook(value).length)
  assert.equal(resolveExportColorGraph({...intent, look: value}).reason, 'unsupported-pipeline')
  for (const variant of ['processed', 'neutral']) {
    assert.throws(() => resolvePreviewColorPlan({ intent, look: value, variant }), { name: 'RangeError', message: 'unsupported-pipeline' })
  }
}
for (const patch of [
  { size: 66, data: new Float32Array(66 ** 3 * 3) }, { kind: 'unknown' },
  { domainMin: [0, 1, 0] }, { data: new Float32Array(3) },
]) refused({ ...look, operator: { ...look.operator, ...patch } })
for (const [side, patch] of [['input', { range: 'unknown'}], ['input', { gamut: 'Display sRGB'}], ['output', { range: '' }]]) {
  refused({ ...look, contract: { ...look.contract, [side]: { ...look.contract[side], ...patch } } })
}
refused({ ...look, contract: { ...look.contract, role: 'technical-output', output: { ...look.contract.output, transfer: 'linear' } } })
refused({ ...look, contract: { ...look.contract, role: 'unknown' } })
assert.deepEqual(validateLook(look), [])
assert.equal(resolveExportColorGraph({...intent, look}).supported, true)
const cameraTable = parseCubeLUT(['TITLE "Card"', '#LUMIXPHOTOSTYLE STD', 'LUT_3D_SIZE 2', ...Array(8).fill('0 0 0')].join('\\n'))
const camera = createTableLook(cameraTable, { role: 'display-look', inputProfile: 'display-srgb' })
assert.equal(camera.ok, true)
assert.equal(resolveExportColorGraph({...intent, look: camera.look}).supported, true)
assert.equal(resolvePreviewColorPlan({intent, look: camera.look}).graph.steps.find(step => step.kind === 'lut3d').size, 2)
assert.equal(resolvePreviewColorPlan({intent, look: camera.look, variant: 'neutral'}).look, null)
table.data[table.data.length-1] = NaN
refused(look)
`
  execFileSync(process.execPath, ['--input-type=module', '--eval', consumer], {
    cwd: new URL('../..', import.meta.url),
  })
})
