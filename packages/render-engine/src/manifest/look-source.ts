import type { FieldRules, IssueReporter } from './record-validation'
import { checkRecord, describeValue, isFields } from './record-validation'
import type { LookSource } from './render-manifest'

const LOOK_SOURCE_FIELDS = {
  file: {
    kind: { oneOf: ['file'] },
    format: { oneOf: ['cube', 'lumix-cube', 'adobe-xmp', 'recipe'] },
    filename: 'basename',
    sha256: 'sha256',
  },
  catalog: {
    kind: { oneOf: ['catalog'] },
    catalog_url: 'nullable-url',
    entry_url: 'url',
    entry_id: 'nonempty-string',
    entry_version: 'nonempty-string',
    asset_sha256: 'sha256',
    license: 'nonempty-string',
  },
} satisfies Record<string, FieldRules>

/** Report each malformed source field at its location in the enclosing record. */
export function checkLookSource(
  source: unknown,
  path: string,
  report: IssueReporter,
): void {
  if (!isFields(source)) {
    report(path, `must be an object, got ${describeValue(source)}.`)
  } else if (source.kind === 'file' || source.kind === 'catalog') {
    checkRecord(source, LOOK_SOURCE_FIELDS[source.kind], path, report)
  } else {
    report(`${path}.kind`, 'must be "file" or "catalog".')
  }
}

/** A recipe source and a recipe-rbf operator come only together. */
export function checkRecipeSourcePairing(
  source: LookSource,
  operator: 'table3d' | 'recipe-rbf',
  path: string,
  report: IssueReporter,
): void {
  const recipe = source.kind === 'file' && source.format === 'recipe'
  if (recipe !== (operator === 'recipe-rbf'))
    report(
      path,
      recipe
        ? 'a recipe source records a recipe-rbf operator.'
        : 'a recipe-rbf operator requires a recipe source.',
    )
}

export function fileLookSource(
  filename: string,
  sha256: string,
  format: Extract<LookSource, { kind: 'file' }>['format'] = 'cube',
): Extract<LookSource, { kind: 'file' }> {
  return {
    kind: 'file',
    format,
    filename: filename.split(/[/\\]/u).at(-1)!,
    sha256,
  }
}

export function lookSourceSha256(source: LookSource): string
export function lookSourceSha256(source?: LookSource | null): string | null
export function lookSourceSha256(source?: LookSource | null): string | null {
  return source?.kind === 'catalog'
    ? source.asset_sha256
    : (source?.sha256 ?? null)
}
