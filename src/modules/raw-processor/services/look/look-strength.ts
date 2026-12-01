/**
 * Named amounts of a look. Strength is continuous; these only mark the
 * detents (and their labels) on the Strength row.
 */
export const LOOK_INTENSITY_PRESETS = {
  light: 0.4,
  standard: 0.7,
  strong: 1,
} as const

/** Where a look from a new source starts, and what a Strength reset returns to. */
export const DEFAULT_LOOK_INTENSITY = LOOK_INTENSITY_PRESETS.standard
