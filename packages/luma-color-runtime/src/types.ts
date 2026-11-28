import type { ColorGamutId } from './constants'
import type { TransferFunctionId } from './log-encoding'
import type { LUTColorProfile, SignalRange } from './registry'

export type LUTContractResolution =
  | {
      kind: 'confirmed'
      contract: StoredLUTContractSelection
      confidence: 'metadata' | 'user' | 'persisted-user'
    }
  | { kind: 'recommended'; recommendations: LUTColorProfile[] }
  | { kind: 'unknown'; issues?: readonly string[] }
  | { kind: 'unsupported-output'; recommendations: LUTColorProfile[] }

export interface LUTContractSelection {
  inputProfile?: string
  role: LUTColorProfile['role']
  inputGamut?: ColorGamutId
  inputTransfer?: TransferFunctionId
  inputRange?: SignalRange
  outputGamut?: ColorGamutId
  outputTransfer?: TransferFunctionId
  outputRange?: SignalRange
}

export interface StoredLUTContractSelection {
  inputProfile?: string
  role: LUTColorProfile['role']
  inputGamut: ColorGamutId
  inputTransfer: TransferFunctionId
  inputRange: SignalRange
  outputGamut?: ColorGamutId
  outputTransfer?: TransferFunctionId
  outputRange?: SignalRange
}
