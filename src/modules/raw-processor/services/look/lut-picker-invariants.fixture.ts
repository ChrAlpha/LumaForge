import assert from 'node:assert/strict'

import type { LUTColorProfile } from '@lumaforge/luma-color-runtime'
import { TIER1_LUT_COLOR_PROFILES as registry } from '@lumaforge/luma-color-runtime'

import type { LUTPickerOutput, LUTPickerState } from './lut-picker-model'
import {
  clear,
  deriveLUTPicker,
  pickerApplication,
  selectInput,
  selectOutput,
} from './lut-picker-model'

export const pickerFiles = [
  ['QuuxZaf.cube', 'unknown'],
  ['Panasonic VLog.cube', 'recommended'],
  ['Display P3.cube', 'recommended'],
  ['Display P3 to Rec709.cube', 'recommended'],
  ['Panasonic VLog to PQ.cube', 'recommended'],
  ['Panasonic VLog to HLG.cube', 'recommended'],
  ['Panasonic VLog to Rec2100.cube', 'recommended'],
  ['Panasonic VLog to VLog.cube', 'recommended'],
  ['Panasonic VLog to Linear.cube', 'recommended'],
  ['Sony to Cineon.cube', 'unsupported-output'],
  ['Sony for LogC.cube', 'unsupported-output'],
] as const

export function rows<T>(list: { suggested: T[]; groups: { items: T[] }[] }) {
  return [...list.suggested, ...list.groups.flatMap((group) => group.items)]
}

function signal(profile: LUTColorProfile, output: boolean) {
  if (
    output &&
    profile.outputGamut &&
    profile.outputTransfer &&
    profile.outputRange
  )
    return [
      profile.outputGamut,
      profile.outputTransfer,
      profile.outputRange,
    ].join(':')
  return [
    profile.inputGamut,
    profile.inputTransfer,
    output && profile.role === 'display-look' ? 'full' : profile.inputRange,
  ].join(':')
}

function inputKey(profile: LUTColorProfile) {
  return [profile.role, signal(profile, false)].join(':')
}

function outputKey(output: LUTPickerOutput) {
  return [output.gamut, output.transfer, output.range].join(':')
}

/** All action paths through depth three. States are shared only when they have
 * the very same input and output carrier objects and the same output fields.
 * Path counts retain every ordering and every repeated press. */
export function checkSequences(
  applied: LUTColorProfile | undefined,
  suggestions: LUTColorProfile[],
) {
  const inputs = new Map<string, LUTColorProfile>()
  const outputs = new Map<string, LUTColorProfile>()
  for (const profile of registry) {
    if (!inputs.has(inputKey(profile))) inputs.set(inputKey(profile), profile)
    if (!outputs.has(signal(profile, false)))
      outputs.set(signal(profile, false), profile)
  }
  for (const profile of [...suggestions].reverse()) {
    inputs.set(inputKey(profile), profile)
    outputs.set(signal(profile, true), profile)
  }
  if (applied) {
    inputs.set(inputKey(applied), applied)
    outputs.set(signal(applied, true), applied)
  }

  function verify(state: LUTPickerState) {
    const view = deriveLUTPicker(state, suggestions)
    const inputRows = rows(view.inputs)
    const outputRows = rows(view.outputs)
    assert.equal(inputRows.length, inputs.size)
    assert.equal(
      new Set(inputRows.map((row) => row.key)).size,
      inputRows.length,
    )
    assert.equal(
      new Set(outputRows.map((row) => row.key)).size,
      outputRows.length,
    )
    for (const row of inputRows) assert.equal(row.value, inputs.get(row.key))
    for (const row of outputRows) {
      assert.equal(outputKey(row.value), row.key)
      assert.equal(row.value.sourceProfile, outputs.get(row.key))
    }
    assert.deepEqual(
      view.inputs.suggested.map((row) => row.key),
      [...new Set(suggestions.map(inputKey))],
    )

    const present = Boolean(applied || state.draft.input || state.draft.output)
    const pressedInputs = inputRows.filter((row) => row.selected)
    const pressedOutputs = outputRows.filter((row) => row.selected)
    assert.equal(pressedInputs.length, Number(present))
    assert.equal(pressedOutputs.length, Number(present))
    assert.equal(pressedInputs[0]?.key, view.pressed.input)
    assert.equal(pressedOutputs[0]?.key, view.pressed.output)
    if (present) {
      const [input] = pressedInputs
      const [output] = pressedOutputs
      const again = pickerApplication(
        selectOutput(selectInput(state, input.value), output.value),
      )
      assert.equal(again.reason, output.reason)
      assert.deepEqual(again, view.apply)
      if (
        applied &&
        input.key === inputKey(applied) &&
        output.key === signal(applied, true)
      ) {
        assert.equal(again.contract, applied)
      }
    }
    if (applied) {
      const retained = outputRows.find(
        (row) => row.key === signal(applied, true),
      )
      assert.ok(retained)
      const choice = pickerApplication(selectOutput(state, retained.value))
      assert.equal(retained.reason, choice.reason)
      if (
        view.input?.role !== 'display-look' &&
        applied.outputTransfer === 'linear'
      ) {
        assert.equal(choice.reason, 'output-transfer-linear')
        assert.equal(choice.contract, undefined)
      }
    }
    // A full or legal registry output is available with every input except
    // linear, which is only admissible for a display-look input.
    const offered = new Set(outputRows.map((row) => row.key))
    for (const profile of registry) {
      const key = signal(profile, false)
      if (
        profile.inputTransfer !== 'linear' ||
        !view.input ||
        view.input.role === 'display-look'
      )
        assert.ok(offered.has(key))
    }
    return { inputRows, outputRows }
  }

  const profileIds = new Map<LUTColorProfile, number>()
  function profileId(profile?: LUTColorProfile) {
    if (!profile) return -1
    if (!profileIds.has(profile)) profileIds.set(profile, profileIds.size)
    return profileIds.get(profile)!
  }
  function stateId({ draft }: LUTPickerState) {
    return [
      profileId(draft.input),
      profileId(draft.output?.sourceProfile),
      draft.output && outputKey(draft.output),
    ].join('/')
  }
  const start = { applied, draft: {} }
  let frontier = new Map([
    [stateId(start), { state: start as LUTPickerState, paths: 1 }],
  ])
  const checked = new Map<string, ReturnType<typeof verify>>()
  let sequences = 0
  for (let depth = 0; depth <= 3; depth++) {
    const next: typeof frontier = new Map()
    for (const [id, { state, paths }] of frontier) {
      sequences += paths
      const view = checked.get(id) ?? verify(state)
      checked.set(id, view)
      if (depth === 3) continue
      const transitions = [
        clear(state),
        ...view.inputRows.map((row) => selectInput(state, row.value)),
        ...view.outputRows.map((row) => selectOutput(state, row.value)),
      ]
      for (const target of transitions) {
        const key = stateId(target)
        const found = next.get(key)
        if (found) found.paths += paths
        else next.set(key, { state: target, paths })
      }
    }
    frontier = next
  }
  return { states: checked.size, sequences }
}
