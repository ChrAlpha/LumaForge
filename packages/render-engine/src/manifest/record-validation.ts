export type Fields = Readonly<Record<string, unknown>>

/** Receives each issue as a dotted path and a message. */
export type IssueReporter = (path: string, message: string) => void

export const SHA256_HEX = /^[0-9a-f]{64}$/

export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function describeValue(value: unknown): string {
  if (value === undefined) return 'missing'
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  if (typeof value === 'string') return `the string ${JSON.stringify(value)}`
  if (typeof value === 'number') return `the number ${String(value)}`
  return `a ${typeof value}`
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export type FieldRule =
  | number
  | 'number'
  | 'count'
  | 'basename'
  | 'url'
  | 'nullable-url'
  | 'string'
  | 'nonempty-string'
  | 'sha256'
  | 'vec3'
  | 'unit-vec3'
  | { readonly oneOf: readonly string[] }
  | { readonly record: FieldRules }
  /** An array of at most `max` items, each held to `item`. */
  | { readonly list: FieldRule; readonly max: number }
  /** A record whose `variant` field (or its absence, keyed '') selects its rules. */
  | {
      readonly variant: string
      readonly records: Readonly<Record<string, FieldRules>>
    }

export type FieldRules = Readonly<Record<string, FieldRule>>

export function checkField(
  value: unknown,
  rule: FieldRule,
  path: string,
  report: IssueReporter,
): void {
  if (typeof rule === 'number') {
    if (value !== rule)
      report(path, `must be ${rule}, got ${describeValue(value)}.`)
    return
  }
  if (typeof rule === 'object') {
    if ('record' in rule) {
      checkRecord(value, rule.record, path, report)
    } else if ('list' in rule) {
      if (!Array.isArray(value))
        report(path, `must be an array, got ${describeValue(value)}.`)
      else if (value.length > rule.max)
        report(
          path,
          `must hold at most ${rule.max} items, got ${value.length}.`,
        )
      else
        value.forEach((item, index) =>
          checkField(item, rule.list, `${path}.${index}`, report),
        )
    } else if ('variant' in rule) {
      const selector = isFields(value) ? value[rule.variant] : undefined
      const key = selector === undefined ? '' : selector
      const rules =
        typeof key === 'string' && Object.hasOwn(rule.records, key)
          ? rule.records[key]
          : undefined
      if (rules) checkRecord(value, rules, path, report)
      else
        report(
          `${path}.${rule.variant}`,
          `must be one of ${Object.keys(rule.records)
            .map((name) => (name ? `"${name}"` : 'absent'))
            .join(', ')}, got ${describeValue(selector)}.`,
        )
    } else if (typeof value !== 'string' || !rule.oneOf.includes(value)) {
      report(
        path,
        `must be ${rule.oneOf.length === 1 ? '' : 'one of '}${rule.oneOf.map((item) => `"${item}"`).join(', ')}, got ${describeValue(value)}.`,
      )
    }
    return
  }
  switch (rule) {
    case 'number':
      if (!isFiniteNumber(value)) {
        report(path, `must be a finite number, got ${describeValue(value)}.`)
      }
      return
    case 'count':
      if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 1
      ) {
        report(path, `must be an integer >= 1, got ${describeValue(value)}.`)
      }
      return
    case 'nonempty-string':
      if (typeof value !== 'string' || !value.trim())
        report(path, 'must be a non-empty string.')
      return
    case 'string':
      if (typeof value !== 'string') {
        report(path, `must be a string, got ${describeValue(value)}.`)
      }
      return
    case 'basename':
      if (
        typeof value !== 'string' ||
        !value ||
        /[/\\]/u.test(value) ||
        value === '.' ||
        value === '..'
      ) {
        report(path, 'must be a basename.')
      }
      return
    case 'url':
    case 'nullable-url':
      if (rule === 'nullable-url' && value === null) return
      if (typeof value !== 'string' || !URL.canParse(value)) {
        report(
          path,
          rule === 'url'
            ? 'must be an absolute URL.'
            : 'must be an absolute URL or null.',
        )
      }
      return
    case 'sha256':
      if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
        report(
          path,
          `must be a lowercase hex SHA-256, got ${describeValue(value)}.`,
        )
      }
      return
    case 'vec3':
      if (
        !Array.isArray(value) ||
        value.length !== 3 ||
        !value.every(isFiniteNumber)
      ) {
        report(path, 'must be an array of 3 finite numbers.')
      }
      return
    case 'unit-vec3':
      if (
        !Array.isArray(value) ||
        value.length !== 3 ||
        !value.every((item) => isFiniteNumber(item) && item >= 0 && item <= 1)
      ) {
        report(path, 'must be an array of 3 numbers within [0, 1].')
      }
  }
}

/**
 * Hold a value to exactly `rules`: an object with every listed field present
 * and of its kind, and no field its writer never records.
 */
export function checkRecord(
  value: unknown,
  rules: FieldRules,
  path: string,
  report: IssueReporter,
): void {
  if (!isFields(value)) {
    report(path, `must be an object, got ${describeValue(value)}.`)
    return
  }
  for (const [key, rule] of Object.entries(rules)) {
    checkField(value[key], rule, `${path}.${key}`, report)
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(rules, key)) {
      report(`${path}.${key}`, 'is not a field of this record.')
    }
  }
}
