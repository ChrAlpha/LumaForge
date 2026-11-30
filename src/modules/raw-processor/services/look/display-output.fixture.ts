import type { StoredLUTContractSelection } from '@lumaforge/luma-color-runtime'

const signals = [
  ['display-p3', 'srgb', 'Display P3 / sRGB'],
  ['prophoto-rgb', 'gamma18', 'ProPhoto RGB / Adobe RGBTable Gamma 1.8'],
  ['srgb-rec709', 'linear', 'sRGB / Rec.709 primaries / Linear'],
] as const

/** The explicit cases use a different input to catch labels derived from the wrong side. */
export const displayOutputCases = signals.flatMap(
  ([gamut, transfer, label]) => {
    const contract: StoredLUTContractSelection = {
      role: 'display-look',
      inputGamut: gamut,
      inputTransfer: transfer,
      inputRange: 'full',
    }
    return [
      { kind: 'display-implied', gamut, transfer, label, contract },
      {
        kind: 'declared',
        gamut,
        transfer,
        label,
        contract: {
          ...contract,
          inputGamut: 'srgb-rec709',
          inputTransfer: 'bt709',
          outputGamut: gamut,
          outputTransfer: transfer,
          outputRange: 'full',
        },
      },
    ] as const
  },
)
