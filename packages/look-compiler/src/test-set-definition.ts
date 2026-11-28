// X-Rite (2016), ColorChecker24 - After November 2014, CIELAB at ICC D50.
// Reproduced from colour-science/colour v0.4.6 (BSD-3-Clause, see LICENSE.colour-science):
// https://github.com/colour-science/colour/blob/v0.4.6/colour/characterisation/datasets/colour_checkers/chromaticity_coordinates.py#L354-L409
const colorCheckerLab = [
  [37.54, 14.37, 14.92],
  [64.66, 19.27, 17.5],
  [49.32, -3.82, -22.54],
  [43.46, -12.74, 22.72],
  [54.94, 9.61, -24.79],
  [70.48, -32.26, -0.37],
  [62.73, 35.83, 56.5],
  [39.43, 10.75, -45.17],
  [50.57, 48.64, 16.67],
  [30.1, 22.54, -20.87],
  [71.77, -24.13, 58.19],
  [71.51, 18.24, 67.37],
  [28.37, 15.42, -49.8],
  [54.38, -39.72, 32.27],
  [42.43, 51.05, 28.62],
  [81.8, 2.67, 80.41],
  [50.63, 51.28, -14.12],
  [49.57, -29.71, -28.32],
  [95.19, -1.03, 2.93],
  [81.29, -0.57, 0.44],
  [66.89, -0.75, -0.06],
  [50.76, -0.13, 0.14],
  [35.63, -0.46, -0.48],
  [20.64, 0.07, -0.46],
] as const

// Each row maps XYZ at ICC D50 to XYZ at D65 (x = 0.3127, y = 0.329).
// B^-1 diag((B D65) / (B D50)) B with the Bradford cone response matrix.
const bradfordD50ToD65 = [
  [0.9555125889283475, -0.023072975173043513, 0.06330908471330182],
  [-0.028324759310118807, 1.0099429264007957, 0.021054438751389005],
  [0.012328703174821265, -0.02053530765430328, 1.3307136899175889],
] as const

export const TEST_SET_DEFINITION = {
  id: 'lumaforge-look-testset',
  version: 1,
  space: 'scene-xyz-d65-relative-to-diffuse-white',
  linear_gamut: 'rec2020',
  gray: {
    middle_gray: 0.18,
    third_stops: [-24, 12],
    octave_factors: [1, 1.2599210498948732, 1.5874010519681994],
    patches_at_zero_ev: [19, 20, 21, 22, 23, 24],
  },
  lattice: {
    space: 'cielab-d65',
    lightness: { min: 5, max: 95, step: 10 },
    opponent: { min: -90, max: 90, step: 15 },
    channel_bounds: [0, 1],
  },
  colorchecker: {
    lab_d50: colorCheckerLab,
    white_xyz: [0.9642, 1, 0.8249],
    bradford_to_d65: bradfordD50ToD65,
    exposure_multipliers: [0.5, 1, 2],
  },
  skin: { l: [35, 85], a: [5, 30], b: [5, 35], patches_at_zero_ev: [1, 2] },
  sky: { l: [45, 85], a: [-15, 5], b: [-45, -15], patches_at_zero_ev: [3] },
  foliage: {
    l: [25, 65],
    a: [-45, -10],
    b: [15, 55],
    patches_at_zero_ev: [4, 11],
  },
  highlights: {
    luminances: [1, 2, 4, 8, 16],
    mix: 'linear-with-equal-luminance-neutral',
    chroma: 0.5,
    primaries_and_secondaries: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0, 1, 1],
      [1, 0, 1],
      [1, 1, 0],
    ],
  },
} as const
