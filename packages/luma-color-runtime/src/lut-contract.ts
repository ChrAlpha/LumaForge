import type { ColorGamutId } from './constants'
import type { TransferFunctionId } from './log-encoding'
import { isDisplayTransfer } from './log-encoding'
import { isRecord } from './record'
import type { LUTColorProfile, LUTRole, SignalRange } from './registry'
import {
  getColorGamut,
  getLUTColorProfile,
  getTransferFunction,
  STORED_IMPLICIT_INPUT_PROFILES,
} from './registry'
import type { LUTContractSelection, StoredLUTContractSelection } from './types'

const SUPPORTED_INTENT_ROLES = new Set<LUTRole>([
  'technical-output',
  'display-look',
  'scene-creative',
  'combined-look-output',
])

export interface LUTContractIssue {
  code: 'unsupported-contract'
  message: string
  field?: keyof LUTContractSelection
}

export type LUTContractResult<T> =
  { ok: true; value: T } | { ok: false; issues: LUTContractIssue[] }

function issue(
  message: string,
  field?: keyof LUTContractSelection,
): LUTContractIssue {
  return { code: 'unsupported-contract', message, ...(field && { field }) }
}

export function isSignalRange(value: unknown): value is SignalRange {
  return value === 'full' || value === 'legal' || value === 'unknown'
}

export function isLUTRole(value: unknown): value is LUTRole {
  return (
    value === 'display-look' ||
    value === 'scene-creative' ||
    value === 'technical-output' ||
    value === 'combined-look-output'
  )
}

export function resolveColorGamutId(value: unknown): ColorGamutId | undefined {
  if (typeof value !== 'string') return undefined
  return getColorGamut(value)?.id
}

export function resolveTransferFunctionId(
  value: unknown,
): TransferFunctionId | undefined {
  if (typeof value !== 'string') return undefined
  return getTransferFunction(value)?.id
}

const DISPLAY_GAMUTS = new Set<ColorGamutId>([
  'srgb-rec709',
  'adobe-rgb',
  'display-p3',
  'prophoto-rgb',
  'rec2020',
])

export function hasDisplayLikeInput(selection: {
  inputGamut?: ColorGamutId
  inputTransfer?: TransferFunctionId
}): boolean {
  return Boolean(
    selection.inputGamut &&
    DISPLAY_GAMUTS.has(selection.inputGamut) &&
    selection.inputTransfer &&
    (isDisplayTransfer(selection.inputTransfer) ||
      selection.inputTransfer === 'linear'),
  )
}

const OUTPUT_FIELDS = ['outputGamut', 'outputTransfer', 'outputRange'] as const

function resolveInputProfileId(input: {
  inputProfile?: string
  inputGamut?: ColorGamutId
  inputTransfer?: TransferFunctionId
}): string | undefined {
  if (input.inputProfile) {
    const explicitProfile = getLUTColorProfile(input.inputProfile)
    if (explicitProfile) return explicitProfile.id
  }

  if (!input.inputGamut || !input.inputTransfer) return undefined

  const matches = STORED_IMPLICIT_INPUT_PROFILES.filter(
    (profile) =>
      profile.inputGamut === input.inputGamut &&
      profile.inputTransfer === input.inputTransfer,
  )

  return matches.length === 1 ? matches[0]?.id : undefined
}

export function hasCompleteOutputContract(selection: {
  outputGamut?: ColorGamutId
  outputTransfer?: TransferFunctionId
  outputRange?: SignalRange
}): boolean {
  return Boolean(
    selection.outputGamut && selection.outputTransfer && selection.outputRange,
  )
}

/** A contract as a user or agent states it: fields the contract rules check. */
export type UncheckedContractSelection = Readonly<
  Partial<Record<keyof LUTContractSelection, unknown>>
>

/**
 * The contract a selection stores, or every reason it cannot be stored. An
 * input profile supplies the input gamut, transfer, and range the selection
 * leaves out and must agree with the ones it states.
 */
export function buildStoredContractSelection(
  selection: UncheckedContractSelection,
): LUTContractResult<StoredLUTContractSelection> {
  if (!isRecord(selection))
    return { ok: false, issues: [issue('A LUT contract is required.')] }

  const issues: LUTContractIssue[] = []
  const supplied = (key: keyof LUTContractSelection) =>
    Object.hasOwn(selection, key)
  const role = isLUTRole(selection.role) ? selection.role : undefined
  if (!role) issues.push(issue('LUT role is unsupported.', 'role'))

  const profile =
    typeof selection.inputProfile === 'string'
      ? getLUTColorProfile(selection.inputProfile)
      : undefined
  if (supplied('inputProfile') && !profile)
    issues.push(
      issue('Input profile is unregistered or invalid.', 'inputProfile'),
    )

  const gamut = resolveColorGamutId(selection.inputGamut)
  const transfer = resolveTransferFunctionId(selection.inputTransfer)
  if (profile && gamut && gamut !== profile.inputGamut)
    issues.push(
      issue('Input gamut conflicts with the input profile.', 'inputGamut'),
    )
  if (profile && transfer && transfer !== profile.inputTransfer)
    issues.push(
      issue(
        'Input transfer conflicts with the input profile.',
        'inputTransfer',
      ),
    )
  const inputGamut = profile?.inputGamut ?? gamut
  const inputTransfer = profile?.inputTransfer ?? transfer
  const inputRange = supplied('inputRange')
    ? selection.inputRange
    : profile?.inputRange
  if (!inputGamut || (supplied('inputGamut') && !gamut)) {
    issues.push(
      issue(
        'Input gamut is missing or unsupported; name an input profile or gamut.',
        'inputGamut',
      ),
    )
  }
  if (!inputTransfer || (supplied('inputTransfer') && !transfer)) {
    issues.push(
      issue(
        'Input transfer is missing or unsupported; name an input profile or transfer.',
        'inputTransfer',
      ),
    )
  }
  if (!isSignalRange(inputRange))
    issues.push(
      issue(
        'Input range is missing or unsupported; name an input profile or range.',
        'inputRange',
      ),
    )

  const outputGamut = resolveColorGamutId(selection.outputGamut)
  const outputTransfer = resolveTransferFunctionId(selection.outputTransfer)
  const outputRange = isSignalRange(selection.outputRange)
    ? selection.outputRange
    : undefined
  if (supplied('outputGamut') && !outputGamut)
    issues.push(issue('Output gamut is unsupported.', 'outputGamut'))
  if (supplied('outputTransfer') && !outputTransfer)
    issues.push(issue('Output transfer is unsupported.', 'outputTransfer'))
  if (supplied('outputRange') && !outputRange)
    issues.push(issue('Output range is unsupported.', 'outputRange'))

  if (
    role === 'display-look' &&
    inputGamut &&
    inputTransfer &&
    !hasDisplayLikeInput({ inputGamut, inputTransfer })
  ) {
    issues.push(issue('Display-look LUT input must be display-like.', 'role'))
  }
  if (role && (role !== 'display-look' || OUTPUT_FIELDS.some(supplied))) {
    for (const field of OUTPUT_FIELDS) {
      if (!supplied(field))
        issues.push(issue(`The ${role} declaration requires ${field}.`, field))
    }
  }

  if (
    issues.length > 0 ||
    !role ||
    !inputGamut ||
    !inputTransfer ||
    !isSignalRange(inputRange)
  ) {
    return { ok: false, issues }
  }

  const inputProfile = resolveInputProfileId({
    inputProfile: profile?.id,
    inputGamut,
    inputTransfer,
  })
  return {
    ok: true,
    value: {
      ...(inputProfile && { inputProfile }),
      role,
      inputGamut,
      inputTransfer,
      inputRange,
      ...(outputGamut && { outputGamut }),
      ...(outputTransfer && { outputTransfer }),
      ...(outputRange && { outputRange }),
    },
  }
}

export function toLUTContractSelection(
  profile: LUTColorProfile,
): StoredLUTContractSelection {
  // A declared signal can have a display label without a registry profile.
  return {
    ...(getLUTColorProfile(profile.id) && { inputProfile: profile.id }),
    role: profile.role,
    inputGamut: profile.inputGamut,
    inputTransfer: profile.inputTransfer,
    inputRange: profile.inputRange,
    ...(profile.outputGamut !== undefined && {
      outputGamut: profile.outputGamut,
    }),
    ...(profile.outputTransfer !== undefined && {
      outputTransfer: profile.outputTransfer,
    }),
    ...(profile.outputRange !== undefined && {
      outputRange: profile.outputRange,
    }),
  }
}

export function formatLUTSignalLabel(
  gamut: ColorGamutId,
  transfer: TransferFunctionId,
): string {
  return `${getColorGamut(gamut)!.label} / ${getTransferFunction(transfer)!.label}`
}

export function describeContractInput(contract: StoredLUTContractSelection): {
  id: string
  label: string
} {
  const profile =
    contract.inputProfile && getLUTColorProfile(contract.inputProfile)
  return profile
    ? { id: profile.id, label: profile.label }
    : {
        id: `${contract.inputGamut}-${contract.inputTransfer}`,
        label: formatLUTSignalLabel(
          contract.inputGamut,
          contract.inputTransfer,
        ),
      }
}

function resolveRole(
  intent: unknown,
  hasCompleteOutput: boolean,
): LUTContractResult<LUTRole> {
  if (
    intent === 'monitoring' ||
    intent === 'calibration' ||
    intent === 'unknown' ||
    typeof intent !== 'string'
  ) {
    return { ok: false, issues: [issue('LUT intent is unsupported.')] }
  }

  if (intent === 'look') {
    return {
      ok: true,
      value: hasCompleteOutput ? 'combined-look-output' : 'scene-creative',
    }
  }

  if (isLUTRole(intent) && SUPPORTED_INTENT_ROLES.has(intent)) {
    return { ok: true, value: intent }
  }

  return { ok: false, issues: [issue('LUT intent is unsupported.')] }
}

/**
 * A catalog may spell its signals as nested records or as flat fields.
 * Validate each supplied spelling and report a contradiction before merging.
 */
function readCatalogSignal(
  lut: Record<string, unknown>,
  side: 'input' | 'output',
  issues: LUTContractIssue[],
) {
  const declared = Object.hasOwn(lut, side)
  const nested = lut[side]
  if (declared && !isRecord(nested)) {
    issues.push(issue(`The catalog ${side} must be a signal record.`))
  }
  const signal: Partial<
    Record<'gamut' | 'transfer' | 'range' | 'profile', unknown>
  > = {}
  const keys =
    side === 'input'
      ? (['gamut', 'transfer', 'range', 'profile'] as const)
      : (['gamut', 'transfer', 'range'] as const)
  for (const key of keys) {
    const flat = side + key[0].toUpperCase() + key.slice(1)
    const hasFlat = Object.hasOwn(lut, flat)
    const hasNested = isRecord(nested) && Object.hasOwn(nested, key)
    if (hasNested && hasFlat && nested[key] !== lut[flat]) {
      // Both notations may use aliases of the same registered identifier.
      const resolve =
        key === 'gamut'
          ? resolveColorGamutId
          : key === 'transfer'
            ? resolveTransferFunctionId
            : undefined
      if (
        !resolve ||
        !resolve(nested[key]) ||
        resolve(nested[key]) !== resolve(lut[flat])
      ) {
        issues.push(issue(`Catalog ${side}.${key} conflicts with ${flat}.`))
      }
    }
    if (hasNested) signal[key] = nested[key]
    else if (hasFlat) signal[key] = lut[flat]
  }
  return signal
}

export function mapProfileLUTContract(
  lut: unknown,
): LUTContractResult<LUTContractSelection> {
  if (!isRecord(lut))
    return { ok: false, issues: [issue('LUT contract is missing.')] }

  const issues: LUTContractIssue[] = []
  const input = readCatalogSignal(lut, 'input', issues)
  const output = readCatalogSignal(lut, 'output', issues)
  const hasOutput =
    Object.hasOwn(lut, 'output') || Object.keys(output).length > 0
  const completeOutput =
    Object.hasOwn(output, 'gamut') && Object.hasOwn(output, 'transfer')
  const intent = resolveRole(lut.intent, completeOutput)
  if (!intent.ok) return { ok: false, issues: [...issues, ...intent.issues] }
  const profile =
    typeof input.profile === 'string'
      ? getLUTColorProfile(input.profile)
      : undefined
  let role = intent.value
  if (
    role === 'display-look' &&
    completeOutput &&
    !hasDisplayLikeInput({
      inputGamut: resolveColorGamutId(input.gamut) ?? profile?.inputGamut,
      inputTransfer:
        resolveTransferFunctionId(input.transfer) ?? profile?.inputTransfer,
    })
  )
    role = 'combined-look-output'

  const selection = buildStoredContractSelection({
    role,
    ...(Object.hasOwn(input, 'profile') && { inputProfile: input.profile }),
    ...(Object.hasOwn(input, 'gamut') && { inputGamut: input.gamut }),
    ...(Object.hasOwn(input, 'transfer') && { inputTransfer: input.transfer }),
    inputRange: Object.hasOwn(input, 'range') ? input.range : 'full',
    ...(Object.hasOwn(output, 'gamut') && { outputGamut: output.gamut }),
    ...(Object.hasOwn(output, 'transfer') && {
      outputTransfer: output.transfer,
    }),
    ...(hasOutput && {
      outputRange: Object.hasOwn(output, 'range') ? output.range : 'full',
    }),
  })
  if (!selection.ok) issues.push(...selection.issues)
  return issues.length ? { ok: false, issues } : selection
}
