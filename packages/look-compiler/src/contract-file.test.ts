import { describe, expect, it } from 'vitest'

import {
  ContractFileSchema,
  contractFileSelection,
  lookContractFile,
  storedContractFile,
} from './contract-file'

describe('lmfg.contract.v1 files', () => {
  it('supplies only the fields a file states', () => {
    const file = ContractFileSchema.parse({
      role: 'display-look',
      input_profile: 'display-srgb',
    })
    expect(contractFileSelection(file)).toEqual({
      role: 'display-look',
      inputProfile: 'display-srgb',
    })
  })

  it('refuses unknown members and roles', () => {
    expect(
      ContractFileSchema.safeParse({ role: 'display-look', extra: 1 }).success,
    ).toBe(false)
    expect(ContractFileSchema.safeParse({ role: 'grade' }).success).toBe(false)
  })

  it('writes a stored contract and a look contract back as files that read the same', () => {
    const stored = {
      role: 'technical-output',
      inputProfile: 'display-srgb',
      inputGamut: 'srgb-rec709',
      inputTransfer: 'srgb',
      inputRange: 'legal',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'srgb',
      outputRange: 'full',
    } as const
    expect(contractFileSelection(storedContractFile(stored))).toEqual(stored)
    const signal = {
      gamut: 'srgb-rec709',
      transfer: 'srgb',
      range: 'full',
    } as const
    expect(
      lookContractFile({ role: 'display-look', input: signal, output: signal }),
    ).toEqual({
      role: 'display-look',
      input_gamut: 'srgb-rec709',
      input_transfer: 'srgb',
      input_range: 'full',
      output_gamut: 'srgb-rec709',
      output_transfer: 'srgb',
      output_range: 'full',
    })
  })
})
