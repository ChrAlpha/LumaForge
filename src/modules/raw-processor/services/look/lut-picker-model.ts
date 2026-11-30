import type {
  LUTColorProfile,
  UnsupportedLUTOutputCause,
} from '@lumaforge/luma-color-runtime'
import {
  hasDisplayLikeInput,
  resolveUnsupportedLUTOutputReason,
  searchLUTColorProfiles,
  TIER1_LUT_COLOR_PROFILES,
} from '@lumaforge/luma-color-runtime'

import type { KnownLUTContractOutput } from './lut-contract'
import {
  describeLUTContractOutput,
  hasDeclaredExecutableOutput,
} from './lut-contract'
import {
  formatLUTContractOutput,
  getProfileContractLabel,
  groupByProfile,
} from './lut-contract-labels'

type Signal = Omit<KnownLUTContractOutput, 'kind'>

export type LUTPickerOutput = Signal & { sourceProfile: LUTColorProfile }

export interface LUTPickerState {
  applied?: LUTColorProfile
  draft: { input?: LUTColorProfile; output?: LUTPickerOutput }
}

export function clear(state: LUTPickerState): LUTPickerState {
  return { applied: state.applied, draft: {} }
}

export function selectInput(
  state: LUTPickerState,
  input: LUTColorProfile,
): LUTPickerState {
  return { ...state, draft: { ...state.draft, input } }
}

export function selectOutput(
  state: LUTPickerState,
  output: LUTPickerOutput,
): LUTPickerState {
  return {
    ...state,
    draft: {
      input: state.draft.input ?? state.applied ?? output.sourceProfile,
      output,
    },
  }
}

function inputKey(profile: LUTColorProfile) {
  return [
    profile.role,
    profile.inputGamut,
    profile.inputTransfer,
    profile.inputRange,
  ].join(':')
}

function outputKey(output: Signal) {
  return [output.gamut, output.transfer, output.range].join(':')
}

function inputSignal(profile: LUTColorProfile): LUTPickerOutput {
  return {
    gamut: profile.inputGamut,
    transfer: profile.inputTransfer,
    range: profile.inputRange,
    sourceProfile: profile,
  }
}

function effectiveOutput(
  profile: LUTColorProfile,
): LUTPickerOutput | undefined {
  const output = describeLUTContractOutput(profile)
  if (output.kind === 'missing') return undefined
  return {
    gamut: output.gamut,
    transfer: output.transfer,
    range: output.range,
    sourceProfile: profile,
  }
}

function selection(state: LUTPickerState) {
  const input = state.draft.input ?? state.applied
  const appliedOutput = state.applied && effectiveOutput(state.applied)
  const output =
    state.draft.output ??
    appliedOutput ??
    (input && (effectiveOutput(input) ?? inputSignal(input)))
  return { input, output, appliedOutput }
}

/** These are the Rec.709 display encodings for which the two-pick editor
 * has always inferred the role from the output. A newly admitted display
 * input can name any table output, including a camera log. */
function isOriginalDisplayInput(input: LUTColorProfile) {
  return (
    input.inputGamut === 'srgb-rec709' &&
    (input.inputTransfer === 'srgb' ||
      input.inputTransfer === 'bt709' ||
      input.inputTransfer === 'gamma24')
  )
}

function composeRole(
  input: LUTColorProfile,
  output: Signal,
): LUTColorProfile['role'] {
  const rec709DisplayOutput =
    output.gamut === 'srgb-rec709' &&
    output.transfer !== 'linear' &&
    hasDisplayLikeInput({
      inputGamut: output.gamut,
      inputTransfer: output.transfer,
    })
  if (
    input.role === 'display-look' &&
    hasDisplayLikeInput(input) &&
    (rec709DisplayOutput ||
      output.transfer === 'linear' ||
      !isOriginalDisplayInput(input))
  )
    return 'display-look'
  if (rec709DisplayOutput) return 'combined-look-output'
  if (
    input.inputGamut === output.gamut &&
    input.inputTransfer === output.transfer
  )
    return 'scene-creative'
  return 'technical-output'
}

type Application =
  | { contract: LUTColorProfile; reason?: undefined }
  | { contract?: undefined; reason: UnsupportedLUTOutputCause }

export function pickerApplication(state: LUTPickerState): Application {
  const { applied } = state
  const { input, output, appliedOutput } = selection(state)
  if (!input || !output) return { reason: 'output-profile-missing' }
  const contract =
    applied &&
    appliedOutput &&
    inputKey(input) === inputKey(applied) &&
    outputKey(output) === outputKey(appliedOutput)
      ? applied
      : {
          ...input,
          role: composeRole(input, output),
          outputGamut: output.gamut,
          outputTransfer: output.transfer,
          outputRange: output.range,
        }
  const reason = resolveUnsupportedLUTOutputReason(contract)
  return reason ? { reason: reason.cause } : { contract }
}

interface Choice<T> {
  key: string
  value: T
  label: string
  profile: LUTColorProfile
}

export interface LUTPickerRow<T> {
  key: string
  label: string
  value: T
  selected: boolean
}

export type LUTPickerOutputRow = LUTPickerRow<LUTPickerOutput> & {
  reason?: UnsupportedLUTOutputCause
}

function inputChoice(value: LUTColorProfile): Choice<LUTColorProfile> {
  return {
    key: inputKey(value),
    value,
    profile: value,
    label: getProfileContractLabel(value),
  }
}

function outputChoice(
  value: LUTPickerOutput,
  declared = false,
): Choice<LUTPickerOutput> {
  return {
    key: outputKey(value),
    value,
    profile: value.sourceProfile,
    label: declared
      ? formatLUTContractOutput(value)
      : value.sourceProfile.label,
  }
}

function profileOutputChoice(profile: LUTColorProfile) {
  const value = effectiveOutput(profile) ?? inputSignal(profile)
  return outputChoice(
    value,
    Boolean(
      profile.outputGamut && profile.outputTransfer && profile.outputRange,
    ),
  )
}

/** Merge by contract key. A search can name a row by a matching alias.
 * The applied contract supplies its exact value wherever its key occurs. */
function optionList<T, Row extends LUTPickerRow<T>>(
  suggestions: Choice<T>[],
  registry: Choice<T>[],
  applied: Choice<T> | undefined,
  selected: Choice<T> | undefined,
  query: string,
  makeRow: (
    row: LUTPickerRow<T>,
    pinned: boolean,
    suggestion?: T,
  ) => Row | undefined,
) {
  const choices = [...suggestions, ...registry]
  if (applied) choices.push(applied)
  if (selected) choices.push(selected)
  const searching = Boolean(query.trim())
  const matches = new Map<string, { choice: Choice<T>; rank: number }>()
  if (searching) {
    const profiles = [...new Set(choices.map((choice) => choice.profile))]
    const profileRanks = new Map(
      searchLUTColorProfiles(query, profiles).map((profile, rank) => [
        profile,
        rank,
      ]),
    )
    for (const choice of choices) {
      const rank = profileRanks.get(choice.profile)
      if (
        rank !== undefined &&
        rank < (matches.get(choice.key)?.rank ?? Infinity)
      )
        matches.set(choice.key, { choice, rank })
    }
  }
  const seen = new Set<string>()
  const suggested: Row[] = []
  const others: (Row & { profile: LUTColorProfile })[] = []
  for (const [index, choice] of choices.entries()) {
    const { key } = choice
    if (seen.has(key)) continue
    seen.add(key)
    const pressed = key === selected?.key
    const pinned = pressed || key === applied?.key
    const match = matches.get(key)
    if (searching && !pinned && !match) continue
    const { label, profile } = match?.choice ?? choice
    const value = key === applied?.key ? applied.value : choice.value
    const isSuggestion = index < suggestions.length
    const row = makeRow(
      { key, label, value, selected: pressed },
      pinned,
      isSuggestion ? choice.value : undefined,
    )
    if (!row) continue
    const showAsSuggested = match
      ? suggestions.includes(match.choice)
      : isSuggestion
    if (showAsSuggested) suggested.push(row)
    else others.push({ ...row, profile })
  }
  if (matches.size) {
    const rank = (row: Row) => matches.get(row.key)?.rank ?? Infinity
    suggested.sort((a, b) => rank(a) - rank(b))
    others.sort((a, b) => rank(a) - rank(b))
  }
  const groups = groupByProfile(others, (row) => row.profile)
  return { suggested, groups, hasMatches: suggested.length + groups.length > 0 }
}

const registryInputs = TIER1_LUT_COLOR_PROFILES.map(inputChoice)
const registryOutputs = TIER1_LUT_COLOR_PROFILES.map((profile) =>
  outputChoice(inputSignal(profile)),
)

export function deriveLUTPicker(
  state: LUTPickerState,
  fileSuggestions: readonly LUTColorProfile[],
  query = '',
) {
  const { input, output, appliedOutput } = selection(state)
  const appliedInput = state.applied && inputChoice(state.applied)
  const inputs = optionList(
    fileSuggestions.map(inputChoice),
    registryInputs,
    appliedInput,
    input && inputChoice(input),
    query,
    (row, _pinned, suggestion) => ({
      ...row,
      // A pressed applied input opens its output for editing. A shortcut
      // applies the file's own declared pair, including its original output.
      recommendation:
        suggestion &&
        hasDeclaredExecutableOutput(suggestion) &&
        !(row.selected && row.key === appliedInput?.key)
          ? suggestion
          : undefined,
    }),
  )
  const outputs = optionList(
    fileSuggestions.map(profileOutputChoice),
    registryOutputs,
    appliedOutput && profileOutputChoice(appliedOutput.sourceProfile),
    output && outputChoice(output),
    query,
    (row, pinned): LUTPickerOutputRow | undefined => {
      const { reason } = pickerApplication(selectOutput(state, row.value))
      if (reason && !pinned) return undefined
      return { ...row, reason }
    },
  )
  return {
    input,
    inputs,
    outputs,
    pressed: {
      input: input && inputKey(input),
      output: output && outputKey(output),
    },
    apply: pickerApplication(state),
  }
}
