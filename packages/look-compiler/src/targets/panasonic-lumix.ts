import type {
  ColorTriplet,
  CubeFormat,
  Look,
} from '@lumaforge/luma-color-runtime'
import {
  createD65RgbTransform,
  createRowBandProcessor,
  getGamutMatrix,
  isHdrTransfer,
  isLumixGrid,
  LUMIX_MAX_GRID,
  matVec3,
  NEUTRAL_USER_COLOR_INTENT,
  resolveExportColorGraph,
  sampleLutTetrahedral,
  sampleLutTrilinear,
  TRANSFER_FUNCTIONS,
  validateLook,
} from '@lumaforge/luma-color-runtime'

import { canonicalLumixCardFilename, cardFilename } from '../card-names'
import type { CompileTarget, TargetOptions } from '../compile'
import type { LumixTable } from './lumix-codec'
import { decodeLumixCube, encodeLumixCube } from './lumix-codec'

type Interpolation = 'trilinear' | 'tetrahedral'

// Panasonic V-Log/V-Gamut Reference Manual rev. 1.0, §§3–4: use the shared
// transfer pair and matrices derived from the specified primaries and D65 white.
// https://pro-av.panasonic.net/en/cinema_camera_varicam_eva/support/pdf/VARICAM_V-Log_V-Gamut.pdf
const vlog = TRANSFER_FUNCTIONS['v-log']
const vgamut = createD65RgbTransform('v-gamut')
const toCamera = getGamutMatrix('prophoto-rgb', 'v-gamut')
const toProPhoto = getGamutMatrix('v-gamut', 'prophoto-rgb')

function hasVlogInput({ contract: { input } }: Look): boolean {
  return (
    input.gamut === 'v-gamut' &&
    input.transfer === 'v-log' &&
    input.range === 'full'
  )
}

function canCopy(look: Look, intensity: number): boolean {
  const { output } = look.contract
  const { size, domainMin, domainMax } = look.operator
  return (
    intensity === 1 &&
    hasVlogInput(look) &&
    output.gamut === 'srgb-rec709' &&
    output.transfer === 'srgb' &&
    output.range === 'full' &&
    isLumixGrid(size) &&
    domainMin.every((x) => x === 0) &&
    domainMax.every((x) => x === 1)
  )
}

function fit(
  look: Look,
  intensity: number,
  _options: TargetOptions,
  signal?: AbortSignal,
): LumixTable {
  if (canCopy(look, intensity))
    return { size: look.operator.size, data: look.operator.data.slice() }
  const size = LUMIX_MAX_GRID
  const graph = resolveExportColorGraph({
    ...NEUTRAL_USER_COLOR_INTENT,
    look,
    intensity,
  })
  if (!graph.supported) throw new Error(graph.message)
  const processor = createRowBandProcessor({
    graph,
    width: size * size,
    rowBandRows: 1,
    output: 'srgb-f64',
  })
  const reflection = Array.from({ length: size }, (_, i) =>
    vlog.decode(i / (size - 1)),
  )
  const plane = new Float32Array(size * size * 3)
  const data = new Float32Array(size ** 3 * 3)
  for (let b = 0; b < size; b++) {
    signal?.throwIfAborted()
    for (let g = 0, i = 0; g < size; g++)
      for (let r = 0; r < size; r++, i += 3) {
        const node = matVec3(toProPhoto, [
          reflection[r],
          reflection[g],
          reflection[b],
        ])
        plane[i] = node[0]
        plane[i + 1] = node[1]
        plane[i + 2] = node[2]
      }
    data.set(processor.processFloatRows(plane, 1), b * plane.length)
  }
  return { size, data }
}

function vlogCodes([r, g, b]: ColorTriplet): ColorTriplet {
  return [vlog.encode(r), vlog.encode(g), vlog.encode(b)]
}

function render(
  table: LumixTable,
  samples: Float64Array,
  toCodes: (rgb: ColorTriplet) => ColorTriplet,
  mode: Interpolation,
): Float64Array {
  const sample =
    mode === 'trilinear' ? sampleLutTrilinear : sampleLutTetrahedral
  const out = new Float64Array(samples.length)
  const pixel: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < samples.length; i += 3) {
    const [r, g, b] = toCodes([samples[i], samples[i + 1], samples[i + 2]])
    sample(table.data, table.size, r, g, b, pixel)
    for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(1, pixel[c]))
  }
  return out
}

const model = {
  id: 'lumix-vlog-ideal',
  version: 1,
  validation: 'spec',
} as const
const decoder = new TextDecoder()

export const panasonicLumixCube = {
  id: 'panasonic-lumix-cube',
  version: 1,
  mediaType: 'text/plain',
  extension: 'CUBE',
  delivery: {
    kind: 'card-root',
    constraints: [
      'Use an alphanumeric basename of at most 8 characters on FAT32.',
    ],
    cardFilename,
  },
  isDeliveredFilename: (name) => canonicalLumixCardFilename(name) === name,
  options: {},
  models: [
    {
      model,
      roles: [
        'display-look',
        'scene-creative',
        'technical-output',
        'combined-look-output',
      ],
      inputClasses: ['camera-log', 'scene-linear', 'display-referred'],
    },
  ],
  formats: ['cube', 'lumix-cube'],
  interpolations: ['trilinear', 'tetrahedral'],
  // A cube declares its grid before its first row, so a size directive in
  // the leading text identifies the format.
  recognizes: (bytes) =>
    /^[\t ]*LUT_3D_SIZE[\t ]/m.test(decoder.decode(bytes.subarray(0, 65536))),
  labels: () => [],
  accepts(look) {
    const issues = validateLook(look)
    if (issues.length)
      return {
        accepted: false,
        reason: 'invalid-look',
        message: issues[0].message,
      }
    if (isHdrTransfer(look.contract.input.transfer))
      return {
        accepted: false,
        reason: 'unsupported-input',
        message: 'The SDR LUMIX target does not accept HDR-signal inputs.',
      }
    return { accepted: true }
  },
  fit,
  encode: encodeLumixCube,
  // Verification passes only a format this target declares.
  decode: (bytes: Uint8Array, format?: string) =>
    decodeLumixCube(bytes, format as CubeFormat | undefined),
  describe(table, look, compiledIntensity?: number) {
    const options = { grid: table.size }
    if (
      compiledIntensity !== undefined &&
      !canCopy(look, compiledIntensity) &&
      table.size === LUMIX_MAX_GRID
    )
      return {
        options,
        eligibility: {
          nodes: 'resampled',
          source_grid: look.operator.size,
          artifact_grid: table.size,
        },
      }
    const sameNodes =
      table.size === look.operator.size &&
      table.data.length === look.operator.data.length &&
      table.data.every((value, i) => Object.is(value, look.operator.data[i]))
    return {
      options,
      eligibility: { nodes: sameNodes ? 'copied' : 'different' },
    }
  },
  renderPipeline(table, set, mode) {
    return render(
      table,
      set.xyzD65,
      (xyz) => vlogCodes(vgamut.fromXyz(xyz)),
      mode,
    )
  },
  renderEncoding(table, set, mode) {
    // Under ideal capture, encoding and pipeline fidelity coincide up to the
    // conversion from the same scene's ProPhoto RGB or D65 XYZ coordinates.
    // The artifact already bakes the complete look at every camera grid node.
    return render(
      table,
      set.prophotoLinear,
      (rgb) => vlogCodes(matVec3(toCamera, rgb)),
      mode,
    )
  },
} as const satisfies CompileTarget<LumixTable, Interpolation>
