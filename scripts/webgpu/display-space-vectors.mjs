// Independent RGB8 references for makeImage() and makeLut() at strength 0.71.
// Solve the published xy primaries for XYZ, adapt D50/D65 with Bradford,
// clip negatives in linear sRGB, and interpolate the three separable grid
// axes in the table encoding. Invert the SDK curves by bisection, then mix
// in encoded sRGB. These six pixels cover out-of-gamut colors and highlights.
export const displaySpacePixels = [0, 1980, 3604, 960, 6304, 314]
export const displaySpaceRgb8 = {
  'display-p3': [
    255, 22, 47, 192, 149, 219, 52, 213, 214, 255, 21, 143, 41, 123, 239, 178,
    54, 163,
  ],
  'adobe-rgb': [
    255, 2, 48, 193, 149, 220, 58, 213, 215, 255, 2, 149, 48, 121, 237, 180, 55,
    164,
  ],
  'prophoto-rgb': [
    255, 29, 52, 202, 150, 223, 79, 214, 218, 255, 29, 162, 81, 124, 247, 188,
    52, 167,
  ],
  rec2020: [
    255, 31, 53, 197, 150, 221, 67, 214, 217, 255, 30, 156, 62, 124, 243, 183,
    54, 166,
  ],
  'srgb-rec709': [
    255, 34, 68, 198, 154, 234, 57, 219, 229, 255, 34, 146, 57, 126, 249, 183,
    66, 175,
  ],
}
