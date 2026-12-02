import type { CompiledArtifact } from '~/lib/looks/look-compile'
import type { LookExport } from '~/lib/looks/look-library'

interface DownloadEnvironment {
  document?: Pick<Document, 'createElement' | 'body'>
  URL?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
}

/** The name of the contract file saved beside a look's source. */
export function lookContractFilename(sourceFilename: string): string {
  return `${sourceFilename}.contract.json`
}

function save(
  data: BlobPart,
  filename: string,
  type: string,
  { document: doc = document, URL: url = URL }: DownloadEnvironment,
) {
  const href = url.createObjectURL(new Blob([data], { type }))
  const link = doc.createElement('a')
  link.href = href
  link.download = filename
  doc.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => url.revokeObjectURL(href), 0)
}

/**
 * Save a look as `lmfg look ingest <source> --contract <file>` reads it: its
 * untouched source, and the contract file that restates its contract when
 * this build can read its record.
 */
export function downloadLookExport(
  exported: LookExport,
  environment: DownloadEnvironment = {},
): void {
  save(
    exported.source.bytes as BlobPart,
    exported.source.filename,
    'application/octet-stream',
    environment,
  )
  if (exported.contract)
    save(
      JSON.stringify(exported.contract, null, 2),
      lookContractFilename(exported.source.filename),
      'application/json',
      environment,
    )
}

/**
 * Save a compiled artifact under the name its target delivers it under. It
 * goes as bytes, as a look's source does: a browser may rename a typed text
 * download after its type.
 */
export function downloadCompiledArtifact(
  artifact: CompiledArtifact,
  environment: DownloadEnvironment = {},
): void {
  save(
    artifact.bytes as BlobPart,
    artifact.filename,
    'application/octet-stream',
    environment,
  )
}
