import type { ColorTriplet, Look } from '@lumaforge/luma-color-runtime'
import {
  compressLutInputToDomain,
  createD65RgbTransform,
  createRowBandProcessor,
  decodeLutSignalRange,
  encodeLutSignalRange,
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

import type { CompileTarget } from '../compile'
import type { LumixTable } from './lumix-codec'
import { decodeLumixCube, encodeLumixCube } from './lumix-codec'

type Interpolation = 'trilinear' | 'tetrahedral'

// Panasonic V-Log/V-Gamut Reference Manual rev. 1.0, §§3–4: use the shared
// transfer pair and matrices derived from the specified primaries and D65 white.
// https://pro-av.panasonic.net/en/cinema_camera_varicam_eva/support/pdf/VARICAM_V-Log_V-Gamut.pdf
const vlog = TRANSFER_FUNCTIONS['v-log']
const vgamut = createD65RgbTransform('v-gamut')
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

function fit(look: Look, intensity: number, signal?: AbortSignal): LumixTable {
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
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        plane.set(
          matVec3(toProPhoto, [reflection[r], reflection[g], reflection[b]]),
          (g * size + r) * 3,
        )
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

export const panasonicLumixCube = {
  id: 'panasonic-lumix-cube',
  version: 1,
  model: { id: 'lumix-vlog-ideal', version: 1, validation: 'spec' },
  acceptedInputClasses: ['camera-log', 'scene-linear', 'display-referred'],
  interpolations: ['trilinear', 'tetrahedral'],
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
  decode: decodeLumixCube,
  describe(table, look, intensity) {
    const copied =
      canCopy(look, intensity) &&
      table.size === look.operator.size &&
      table.data.every((value, i) => Object.is(value, look.operator.data[i]))
    return {
      options: { grid: table.size },
      labels: copied
        ? []
        : [`resampled-${look.operator.size}-to-${table.size}`],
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
  renderEncoding(table, look, set, mode) {
    // A display look's base clips scene light. Its display signal cannot uniquely
    // locate a sample on the camera grid. Scene inputs have an explicit inverse.
    if (look.contract.role === 'display-look') return null
    const { input } = look.contract
    const { domainMin, domainMax } = look.operator
    const sourceMatrix = getGamutMatrix('prophoto-rgb', input.gamut)
    const toCamera = getGamutMatrix(input.gamut, 'v-gamut')
    const transfer = TRANSFER_FUNCTIONS[input.transfer]
    const legal = input.range === 'legal'
    return render(
      table,
      set.prophotoLinear,
      (rgb) => {
        const [r, g, b] = matVec3(sourceMatrix, rgb)
        const encode = (x: number) =>
          encodeLutSignalRange(transfer.encode(x), legal)
        const signal = compressLutInputToDomain(
          [encode(r), encode(g), encode(b)],
          domainMin,
          domainMax,
        )
        if (hasVlogInput(look)) return signal
        const decode = (x: number) =>
          transfer.decode(decodeLutSignalRange(x, legal))
        return vlogCodes(
          matVec3(toCamera, [
            decode(signal[0]),
            decode(signal[1]),
            decode(signal[2]),
          ]),
        )
      },
      mode,
    )
  },
} as const satisfies CompileTarget<LumixTable, Interpolation> & {
  readonly acceptedInputClasses: readonly string[]
}
