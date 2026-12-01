// @vitest-environment node
import { readFile } from 'node:fs/promises'

import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import {
  ContractFileSchema,
  contractFileSelection,
  lookContractFile,
  storedContractFile,
} from './contract-file'
import { lookFileFormat, parseLookSource, resolveLookSource } from './ingest'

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

  it('restates every format so ingest gives the same look again', async () => {
    const encoder = new TextEncoder()
    const cube = (lines: string[], size = 17) => {
      const rows: string[] = []
      const last = size - 1
      for (let b = 0; b < size; b++)
        for (let g = 0; g < size; g++)
          for (let r = 0; r < size; r++)
            rows.push(`${r / last} ${g / last} ${b / last}`)
      return encoder.encode(
        [...lines, `LUT_3D_SIZE ${size}`, ...rows].join('\n'),
      )
    }
    const xmp = new Uint8Array(
      await readFile(
        new URL('./testing/neon-pink-and-blue.xmp', import.meta.url),
      ),
    )
    const sources: [Uint8Array, string, Record<string, unknown>?][] = [
      [
        cube([
          '# LUMAFORGE_ROLE=display-look',
          '# LUMAFORGE_INPUT_PROFILE=display-srgb',
        ]),
        'display.cube',
      ],
      [
        cube(['TITLE "V-Log to Rec709"']),
        'vlog.cube',
        {
          role: 'combined-look-output',
          inputProfile: 'panasonic-vgamut-vlog',
          inputRange: 'legal',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'bt709',
          outputRange: 'legal',
        },
      ],
      [xmp, 'neon.xmp'],
      [
        encoder.encode(
          JSON.stringify({
            schema: 'lumaforge.recipe.v1',
            control_points: [
              { source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] },
            ],
          }),
        ),
        'warm.json',
      ],
      [
        cube(['TITLE "Card"', '#LUMIXPHOTOSTYLE STD'], 2),
        'STYLE.CUBE',
        { role: 'display-look', inputProfile: 'display-srgb' },
      ],
    ]
    for (const [bytes, filename, contract] of sources) {
      const format = lookFileFormat(filename, { prefix: bytes })
      if (!format.ok) throw new Error(format.refusal.message)
      const parsed = await parseLookSource(
        { filename, sha256: sha256Hex(bytes), bytes },
        format.value,
      )
      if (!parsed.ok) throw new Error(parsed.refusal.message)
      const first = resolveLookSource(parsed.value, { contract })
      if (!first.ok) throw new Error(first.refusal.message)
      const file = ContractFileSchema.parse(
        JSON.parse(
          JSON.stringify(
            lookContractFile(first.value.record.identity.contract),
          ),
        ),
      )
      const again = resolveLookSource(parsed.value, {
        contract: contractFileSelection(file),
      })
      if (!again.ok) throw new Error(`${filename}: ${again.refusal.message}`)
      expect(again.value.record.look_sha256).toBe(
        first.value.record.look_sha256,
      )
    }
  })
})
