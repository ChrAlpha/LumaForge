import type {
  ColorFieldBounds,
  UserColorScalarKey,
} from '@lumaforge/luma-color-runtime'
import {
  HSL_BAND_IDS,
  HSL_SHIFT_BOUNDS,
  LOOK_INTENSITY_BOUNDS,
  USER_COLOR_FIELD_BOUNDS,
} from '@lumaforge/luma-color-runtime'
import { z } from 'zod'

export const LUT_ROLES = [
  'display-look',
  'scene-creative',
  'technical-output',
  'combined-look-output',
] as const
export const SIGNAL_RANGES = ['full', 'legal', 'unknown'] as const

export const LutContractInputSchema = z.strictObject({
  role: z.enum(LUT_ROLES),
  input_profile: z.string().min(1).optional(),
  input_gamut: z.string().min(1).optional(),
  input_transfer: z.string().min(1).optional(),
  input_range: z.enum(SIGNAL_RANGES).optional(),
  output_gamut: z.string().min(1).optional(),
  output_transfer: z.string().min(1).optional(),
  output_range: z.enum(SIGNAL_RANGES).optional(),
})

export const LookReferenceSchema = z.union([
  z.strictObject({ id: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.strictObject({ path: z.string().min(1), contract: LutContractInputSchema }),
])

const slider = (min: number, max: number) => z.number().min(min).max(max)
const bounded = ({ min, max }: ColorFieldBounds) => slider(min, max)

/** The CLI name of each shared user color field. */
export const USER_COLOR_PARAM_KEYS = Object.freeze({
  exposure_ev: 'userExposureEv',
  contrast: 'userContrast',
  highlights: 'userHighlights',
  shadows: 'userShadows',
  whites: 'userWhites',
  blacks: 'userBlacks',
  temperature: 'userTemperature',
  tint: 'userTint',
  saturation: 'userSaturation',
  vibrance: 'userVibrance',
} as const satisfies Record<string, UserColorScalarKey>)
export type UserColorParamKey = keyof typeof USER_COLOR_PARAM_KEYS

const userColorField = (key: UserColorParamKey) =>
  bounded(USER_COLOR_FIELD_BOUNDS[USER_COLOR_PARAM_KEYS[key]])

export const BandShiftSchema = z.strictObject({
  hue: bounded(HSL_SHIFT_BOUNDS).optional(),
  saturation: bounded(HSL_SHIFT_BOUNDS).optional(),
  lightness: bounded(HSL_SHIFT_BOUNDS).optional(),
})

export const SelectiveColorSchema = z.strictObject(
  Object.fromEntries(
    HSL_BAND_IDS.map((band) => [band, BandShiftSchema.optional()]),
  ) as Record<
    (typeof HSL_BAND_IDS)[number],
    z.ZodOptional<typeof BandShiftSchema>
  >,
)

/** Field schemas without defaults — shared by the full and override shapes. */
const PARAM_FIELDS = {
  exposure_ev: userColorField('exposure_ev'),
  contrast: userColorField('contrast'),
  highlights: userColorField('highlights'),
  shadows: userColorField('shadows'),
  whites: userColorField('whites'),
  blacks: userColorField('blacks'),
  temperature: userColorField('temperature'),
  tint: userColorField('tint'),
  saturation: userColorField('saturation'),
  vibrance: userColorField('vibrance'),
  intensity: bounded(LOOK_INTENSITY_BOUNDS),
  raw_render_exposure: z.union([z.literal('auto'), slider(-3, 3)]),
  selective_color: SelectiveColorSchema.nullable(),
  look: LookReferenceSchema.nullable(),
} as const

/**
 * The CLI's own defaults. A look applies at full strength unless a params
 * file says otherwise, and the RAW render exposure resolves from the source.
 */
export const PARAM_DEFAULTS = {
  exposure_ev: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  intensity: 1,
  raw_render_exposure: 'auto' as const,
  selective_color: null,
  look: null,
}

export const NUMERIC_PARAM_KEYS = [
  ...(Object.keys(USER_COLOR_PARAM_KEYS) as UserColorParamKey[]),
  'intensity',
] as const satisfies readonly ParamKey[]

type ParamKey = keyof typeof PARAM_FIELDS
type ParamFields = typeof PARAM_FIELDS

const PARAM_ENTRIES = Object.entries(PARAM_FIELDS) as {
  [K in ParamKey]: [K, ParamFields[K]]
}[ParamKey][]

export const RenderParamsSchema = z
  .strictObject({
    schema: z.literal('lmfg.params.v2').optional(),
    ...(Object.fromEntries(
      PARAM_ENTRIES.map(([key, field]) => [
        key,
        (field as z.ZodType).default(PARAM_DEFAULTS[key]),
      ]),
    ) as { [K in ParamKey]: z.ZodDefault<ParamFields[K]> }),
  })
  .transform(({ schema: _schema, ...rest }) => rest)

export const RenderParamsOverrideSchema = z.strictObject(PARAM_FIELDS).partial()

export type RenderParams = z.output<typeof RenderParamsSchema>
export type RenderParamsOverride = z.output<typeof RenderParamsOverrideSchema>
export type LookReference = z.output<typeof LookReferenceSchema>
export type LutContractInput = z.output<typeof LutContractInputSchema>

export function parseRenderParams(input: unknown): RenderParams {
  return RenderParamsSchema.parse(input ?? {})
}

export function mergeRenderParams(
  base: RenderParams,
  override: RenderParamsOverride,
): RenderParams {
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (value !== undefined) merged[key] = value
  }
  if (override.selective_color != null) {
    const selectiveOverride = SelectiveColorSchema.parse(
      override.selective_color,
    )
    let selectiveColor = base.selective_color
    for (const band of HSL_BAND_IDS) {
      const shift = selectiveOverride[band]
      if (shift === undefined) continue
      const axes = Object.entries(shift).filter(
        ([, value]) => value !== undefined,
      )
      if (axes.length === 0) continue
      selectiveColor = {
        ...selectiveColor,
        [band]: {
          ...selectiveColor?.[band],
          ...Object.fromEntries(axes),
        },
      }
    }
    merged.selective_color = selectiveColor
  }
  return RenderParamsSchema.parse(merged)
}
