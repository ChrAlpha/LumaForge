// Adobe DNG SDK 1.7.1, dng_color_space.cpp: dng_function_GammaEncode_1_8
// and dng_function_GammaEncode_2_2. Each joins a cubic Hermite toe to a power.
function adobeGamma(
  exponent: number,
  linearEnd: number,
  encodedEnd: number,
  endSlope: number,
) {
  const initialSlope = 32 * linearEnd
  const finalSlope = endSlope * linearEnd
  // Coefficients on the unit interval between black and the join.
  const a = initialSlope + finalSlope - 2 * encodedEnd
  const b = 3 * encodedEnd - 2 * initialSlope - finalSlope
  const c = initialSlope
  const toe = (t: number) => ((a * t + b) * t + c) * t
  return {
    exponent,
    linearEnd,
    encodedEnd,
    coefficients: [a, b, c] as const,
    encode(linear: number) {
      if (linear <= 0) return 0
      return linear <= linearEnd
        ? toe(linear / linearEnd)
        : linear ** (1 / exponent)
    },
    decode(encoded: number) {
      if (encoded <= 0) return 0
      if (encoded >= encodedEnd) return encoded ** exponent
      let t = encoded / encodedEnd
      for (let i = 0; i < 5; i++)
        t -= (toe(t) - encoded) / ((3 * a * t + 2 * b) * t + c)
      return t * linearEnd
    },
  }
}

export const adobeGamma18 = adobeGamma(
  1.8,
  0.00082118790552,
  0.019310851,
  13.064306598,
)
export const adobeGamma22 = adobeGamma(
  2.2,
  0.0034800731,
  0.0763027458,
  9.9661890075,
)

// dng_big_table.cpp: dng_rgb_to_rgb_table_data selects the continuous Rec.709
// curve in dng_color_space.h (dng_function_GammaEncode_Rec709) for Rec.2020.
// Binary64 representation of the SDK coefficient 1.0992968268094429.
export const rec2020Alpha = 1.099296826809443
export const rec2020Beta = 0.0180539685108078
