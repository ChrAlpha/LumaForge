import { parseCubeLUT } from '@lumaforge/luma-color-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  contractChoiceKey,
  getStoredLUTContractSelection,
} from './profile-resolution'

const SELECTIONS_KEY = 'lumaforge.lutProfileSelections.v1'

// Literal records the deployed writer leaves in browser storage: structured
// contracts with canonical profile, gamut and transfer IDs, never bare strings.
const PRODUCTION_RECORDS = {
  'fp-display-srgb': {
    inputProfile: 'display-srgb',
    role: 'display-look',
    inputGamut: 'srgb-rec709',
    inputTransfer: 'srgb',
    inputRange: 'full',
  },
  'fp-rec709-gamma24': {
    inputProfile: 'rec709-gamma24',
    role: 'display-look',
    inputGamut: 'srgb-rec709',
    inputTransfer: 'gamma24',
    inputRange: 'full',
  },
  'fp-vlog-rec709': {
    inputProfile: 'panasonic-vgamut-vlog',
    role: 'combined-look-output',
    inputGamut: 'v-gamut',
    inputTransfer: 'v-log',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'bt709',
    outputRange: 'full',
  },
  'fp-slog3-scene': {
    inputProfile: 'sony-sgamut3cine-slog3',
    role: 'scene-creative',
    inputGamut: 's-gamut3-cine',
    inputTransfer: 's-log3',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'gamma24',
    outputRange: 'legal',
  },
  'fp-nikon-zr': {
    inputProfile: 'nikon-zr-rwg-log3g10',
    role: 'technical-output',
    inputGamut: 'red-wide-gamut-rgb',
    inputTransfer: 'log3g10',
    inputRange: 'full',
    outputGamut: 'rec2020',
    outputTransfer: 'linear',
    outputRange: 'unknown',
  },
  'fp-combined-p3': {
    role: 'combined-look-output',
    inputGamut: 'display-p3',
    inputTransfer: 'srgb',
    inputRange: 'full',
    outputGamut: 'display-p3',
    outputTransfer: 'srgb',
    outputRange: 'full',
  },
  'fp-custom-rwg': {
    role: 'combined-look-output',
    inputGamut: 'red-wide-gamut-rgb',
    inputTransfer: 'log3g10',
    inputRange: 'legal',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: 'full',
  },
  'fp-gamut-only-match': {
    inputProfile: 'fuji-fgamut-flog2',
    role: 'combined-look-output',
    inputGamut: 'f-gamut',
    inputTransfer: 'f-log2',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'bt709',
    outputRange: 'full',
  },
} as const

const PRODUCTION_FINGERPRINTS = Object.keys(
  PRODUCTION_RECORDS,
) as (keyof typeof PRODUCTION_RECORDS)[]

function seedSelections(records: Record<string, unknown>) {
  localStorage.setItem(SELECTIONS_KEY, JSON.stringify(records))
}

describe('stored LUT contract choices', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('reads every deployed record back unchanged', () => {
    seedSelections(PRODUCTION_RECORDS)

    for (const fingerprint of PRODUCTION_FINGERPRINTS) {
      expect(getStoredLUTContractSelection(fingerprint)).toEqual(
        PRODUCTION_RECORDS[fingerprint],
      )
    }
  })

  const UNWRITTEN_RECORDS: Record<string, unknown> = {
    'bare-profile-id': 'display-srgb',
    'bare-alias': 'vlog',
    'bare-registry-alias': 'Panasonic VLog',
    'alias-profile-id': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputProfile: 'vlog',
    },
    'registry-alias-profile-id': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputProfile: 'Panasonic VLog',
    },
    'unknown-profile-id': {
      ...PRODUCTION_RECORDS['fp-custom-rwg'],
      inputProfile: 'not-a-profile',
    },
    'gamut-label': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputGamut: 'V-Gamut',
    },
    'transfer-label': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputTransfer: 'V-Log',
    },
    'output-gamut-label': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      outputGamut: 'Rec.709',
    },
    'missing-unique-profile-id': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputProfile: undefined,
    },
    'invalid-output-range': {
      ...PRODUCTION_RECORDS['fp-display-srgb'],
      outputRange: 'bogus',
    },
    'empty-output-range': {
      ...PRODUCTION_RECORDS['fp-display-srgb'],
      outputRange: '',
    },
    'empty-output-range-on-output-role': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      outputRange: '',
    },
    'empty-profile-id': {
      ...PRODUCTION_RECORDS['fp-custom-rwg'],
      inputProfile: '',
    },
    'null-output-field': {
      ...PRODUCTION_RECORDS['fp-display-srgb'],
      outputGamut: null,
    },
    'extra-field': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      lutInputProfile: 'v-log',
    },
    'conflicting-profile': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputProfile: 'sony-sgamut3cine-slog3',
    },
    'incomplete-output': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      outputRange: undefined,
    },
    'missing-input-range': {
      ...PRODUCTION_RECORDS['fp-display-srgb'],
      inputRange: undefined,
    },
    'invalid-role': { ...PRODUCTION_RECORDS['fp-display-srgb'], role: 'look' },
    'numeric-profile-id': {
      ...PRODUCTION_RECORDS['fp-custom-rwg'],
      inputProfile: 42,
    },
    'object-gamut': {
      ...PRODUCTION_RECORDS['fp-vlog-rec709'],
      inputGamut: { id: 'v-gamut' },
    },
    array: [PRODUCTION_RECORDS['fp-display-srgb']],
    null: null,
    number: 42,
  }

  it.each(Object.keys(UNWRITTEN_RECORDS))(
    'rejects the unwritten %s record',
    (fingerprint) => {
      seedSelections({
        ...PRODUCTION_RECORDS,
        [fingerprint]: UNWRITTEN_RECORDS[fingerprint],
      })

      expect(getStoredLUTContractSelection(fingerprint)).toBeUndefined()
      expect(getStoredLUTContractSelection('fp-vlog-rec709')).toEqual(
        PRODUCTION_RECORDS['fp-vlog-rec709'],
      )
    },
  )

  it('ignores a registry that is not a record object', () => {
    localStorage.setItem(
      SELECTIONS_KEY,
      JSON.stringify([PRODUCTION_RECORDS['fp-display-srgb']]),
    )
    expect(getStoredLUTContractSelection('0')).toBeUndefined()

    localStorage.setItem(SELECTIONS_KEY, '{not json')
    expect(getStoredLUTContractSelection('fp-display-srgb')).toBeUndefined()
  })

  it('reads nothing when storage is absent or throws', () => {
    seedSelections(PRODUCTION_RECORDS)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is blocked')
    })
    expect(getStoredLUTContractSelection('fp-display-srgb')).toBeUndefined()
    vi.restoreAllMocks()

    vi.stubGlobal('localStorage', undefined)
    expect(getStoredLUTContractSelection('fp-display-srgb')).toBeUndefined()
    vi.unstubAllGlobals()
  })
})

describe('deployed cube contract-choice keys', () => {
  const table = [
    'LUT_3D_SIZE 17',
    ...Array.from({ length: 17 ** 3 }).fill('0 0 0'),
  ].join('\n')
  it.each([
    [table, 'lut-1trrhvj'],
    [
      `# note\r\nTITLE "Fôret 🌲"\r\n${table.replaceAll('\n', '\r\n')}`,
      'lut-ejf9z1',
    ],
    [`${table}\n# changed`, 'lut-10obp5g'],
    [table.replace('0 0 0', '0.1 0 0'), 'lut-gn7mpy'],
  ])('matches the deployed writer ($1)', (source, expected) => {
    for (const name of ['base.cube', 'renamed.cube'])
      expect(
        contractChoiceKey(parseCubeLUT(source, { sourceName: name }), source),
      ).toBe(expected)
  })
})
