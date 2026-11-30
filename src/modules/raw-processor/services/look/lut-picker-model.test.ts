import process from 'node:process'

import type {
  LUTColorProfile,
  StoredLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import {
  createTableLook,
  getLUTColorProfile,
  resolveLookRenditions,
  resolveUnsupportedLUTOutputReason,
  toLUTContractSelection,
} from '@lumaforge/luma-color-runtime'
import { describe, expect, it } from 'vitest'

import {
  applyLUTContractSelection,
  parseBrowserCube,
} from '~/lib/lut/profile-resolution'

import { createTestCube } from '../../test-support/builders'
import { getResolvedProfile } from './lut-contract'
import {
  checkSequences,
  pickerFiles,
  rows,
} from './lut-picker-invariants.fixture'
import {
  clear,
  deriveLUTPicker,
  pickerApplication,
  selectInput,
  selectOutput,
} from './lut-picker-model'

const vlog = getLUTColorProfile('panasonic-vgamut-vlog')!
const p3 = getLUTColorProfile('display-p3-srgb')!
const scene: LUTColorProfile = {
  ...vlog,
  outputGamut: 'aces-ap1',
  outputTransfer: 'acescc',
  outputRange: 'full',
}
const linear: LUTColorProfile = {
  ...p3,
  outputGamut: 'srgb-rec709',
  outputTransfer: 'linear',
  outputRange: 'full',
}
const combined: LUTColorProfile = {
  ...p3,
  role: 'combined-look-output',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'gamma24',
  outputRange: 'full',
}
const technical: LUTColorProfile = {
  ...vlog,
  role: 'technical-output',
  inputRange: 'unknown',
  outputGamut: 'display-p3',
  outputTransfer: 'gamma22',
  outputRange: 'legal',
}
const cube = createTestCube('QuuxZaf')

describe('lut picker model', () => {
  it.each(pickerFiles)(
    'checks all picker sequences for %s',
    (sourceName, kind) => {
      const file = parseBrowserCube(cube, { sourceName })
      expect(file.profileResolution.kind).toBe(kind)
      const suggestions = file.fileRecommendations ?? []
      let states = 0
      let sequences = 0
      for (const applied of [
        undefined,
        scene,
        linear,
        p3,
        technical,
        combined,
      ]) {
        if (applied) {
          const confirmed = applyLUTContractSelection(
            file,
            toLUTContractSelection(applied),
          )!
          expect(confirmed.fileRecommendations).toBe(file.fileRecommendations)
        }
        const result = checkSequences(applied, suggestions)
        states += result.states
        sequences += result.sequences
      }
      process.stdout.write(
        `${JSON.stringify({ sourceName, states, sequences })}\n`,
      )
    },
    30_000,
  )

  it('preserves the declared role, rendition and the exact unnamed or implied contract', () => {
    const file = parseBrowserCube(cube)
    const declared: StoredLUTContractSelection[] = [
      toLUTContractSelection(scene),
      {
        role: 'display-look',
        inputGamut: 'display-p3',
        inputTransfer: 'srgb',
        inputRange: 'full',
      },
    ]
    for (const contract of declared) {
      const applied = getResolvedProfile(null, {
        kind: 'confirmed',
        confidence: 'metadata',
        contract,
      })!
      const state = { applied, draft: {} }
      const pressInput = rows(deriveLUTPicker(state, []).inputs).find(
        (row) => row.selected,
      )!
      const next = selectInput(state, pressInput.value)
      const pressOutput = rows(deriveLUTPicker(next, []).outputs).find(
        (row) => row.selected,
      )!
      const profile = pickerApplication(
        selectOutput(next, pressOutput.value),
      ).contract!
      expect(profile).toBe(applied)
      expect(toLUTContractSelection(profile)).toEqual(contract)
      const result = createTableLook(file, toLUTContractSelection(profile))
      expect(result.ok && resolveLookRenditions(result.look).hdr).toBe(
        contract.role === 'scene-creative' ? 'scene-light' : 'none',
      )
    }
  })

  it('retains an incompatible applied output through search, rejection and clear', () => {
    const state = selectInput({ applied: linear, draft: {} }, vlog)
    const view = deriveLUTPicker(state, [], 'QuuxZaf')
    const [output] = rows(view.outputs)
    expect(output).toMatchObject({
      selected: true,
      reason: 'output-transfer-linear',
    })
    expect(view.apply).toEqual({ reason: 'output-transfer-linear' })
    expect(pickerApplication(selectOutput(state, output.value))).toEqual(
      view.apply,
    )
    expect(pickerApplication(clear(state))).toEqual({ contract: linear })
  })

  it('keeps the file value for an equal registry key and the applied value under either search', () => {
    const alias = { ...vlog, label: 'Monochrome', inputRange: 'legal' as const }
    const other = { ...alias, id: 'other', label: 'Monochrome alternate' }
    const applied = {
      ...alias,
      ...({
        outputGamut: 'v-gamut',
        outputTransfer: 'v-log',
        outputRange: 'legal',
      } as const),
    }
    for (const query of ['', 'Monochrome', 'unrelated-search']) {
      const view = deriveLUTPicker(
        { applied, draft: {} },
        [other, alias],
        query,
      )
      expect(view.inputs.suggested).toMatchObject([
        { value: applied, selected: true },
      ])
      expect(view.outputs.suggested).toMatchObject([
        { value: { sourceProfile: applied }, selected: true },
      ])
    }
    expect(
      deriveLUTPicker({ draft: {} }, [other, alias]).inputs.suggested[0].value,
    ).toBe(other)
  })

  it('shows the matching registry alias and group while retaining the contract for its key', () => {
    const red = getLUTColorProfile('red-rwg-log3g10')!
    const nikon = getLUTColorProfile('nikon-zr-rwg-log3g10')!
    const applied = {
      ...red,
      outputGamut: red.inputGamut,
      outputTransfer: red.inputTransfer,
      outputRange: red.inputRange,
    }
    for (const current of [undefined, applied]) {
      const state = { applied: current, draft: {} }
      const value = current ?? red
      for (const [query, label, groupLabel] of [
        ['ZR', nikon.label, 'Nikon'],
        ['RED RWG Log3G10', red.label, 'RED'],
        ['', red.label, 'RED'],
      ]) {
        const { inputs, outputs } = deriveLUTPicker(state, [], query)
        const input = inputs.groups
          .find((group) => group.label === groupLabel)
          ?.items.find((row) => row.value === value)
        expect(input).toMatchObject({
          key: 'scene-creative:red-wide-gamut-rgb:log3g10:full',
          label,
          selected: Boolean(current),
        })
        const output = outputs.groups
          .find((group) => group.label === groupLabel)
          ?.items.find((row) => row.value.sourceProfile === value)
        expect(output).toMatchObject({
          key: 'red-wide-gamut-rgb:log3g10:full',
          label,
          selected: Boolean(current),
        })
      }
    }
    const [hint] = parseBrowserCube(cube, {
      sourceName: 'RED RWG Log3G10.cube',
    }).fileRecommendations!
    const { inputs } = deriveLUTPicker({ draft: {} }, [hint], 'ZR')
    expect(inputs.groups[0].label).toBe('Nikon')
    expect(inputs.groups[0].items[0].label).toBe(nikon.label)
    expect(inputs.groups[0].items[0].value).toBe(hint)
    expect(
      deriveLUTPicker({ draft: {} }, [hint]).inputs.suggested[0].value,
    ).toBe(hint)
  })

  it.each(['Panasonic VLog.cube', 'Display P3.cube'])(
    'keeps the input-only suggestion from %s editable after applying it',
    (sourceName) => {
      const [hint] = parseBrowserCube(cube, { sourceName }).fileRecommendations!
      const applied: LUTColorProfile = {
        ...hint,
        outputGamut: hint.inputGamut,
        outputTransfer: hint.inputTransfer,
        outputRange: 'full',
      }
      for (const state of [
        { draft: {} },
        { applied, draft: {} },
        selectInput({ applied, draft: {} }, technical),
      ]) {
        const row = deriveLUTPicker(state, [hint]).inputs.suggested[0]
        expect(row.recommendation).toBeUndefined()
        expect(row.value).toBe(state.applied ?? hint)
      }
    },
  )

  it('offers the parsed complete suggestion unless its row is the pressed applied input', () => {
    const [hint] = parseBrowserCube(cube, {
      sourceName: 'Panasonic VLog to Rec709.cube',
    }).fileRecommendations!
    const applied = { ...hint, outputTransfer: 'srgb' as const }
    const state = { applied, draft: {} }
    expect(
      deriveLUTPicker({ draft: {} }, [hint]).inputs.suggested[0].recommendation,
    ).toBe(hint)
    const pressed = deriveLUTPicker(state, [hint]).inputs.suggested[0]
    expect(pressed.selected).toBe(true)
    expect(pressed.value).toBe(applied)
    expect(pressed.recommendation).toBeUndefined()
    const otherInput = selectInput(state, p3)
    const unpressed = deriveLUTPicker(otherInput, [hint]).inputs.suggested[0]
    expect(unpressed.selected).toBe(false)
    expect(unpressed.value).toBe(applied)
    expect(unpressed.recommendation).toBe(hint)
  })

  it('represents a complete recommendation with an unknown range as an input to finish', () => {
    const [profile] = parseBrowserCube(cube, {
      sourceName: 'Panasonic VLog to VLog.cube',
    }).fileRecommendations!
    expect(resolveUnsupportedLUTOutputReason(profile)?.cause).toBe(
      'output-range-unknown',
    )
    const state = selectInput({ draft: {} }, profile)
    const view = deriveLUTPicker(state, [profile])
    expect(view.inputs.suggested[0].recommendation).toBeUndefined()
    expect(rows(view.outputs).find((row) => row.selected)?.reason).toBe(
      'output-range-unknown',
    )
  })
})
