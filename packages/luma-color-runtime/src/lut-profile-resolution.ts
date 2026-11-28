import { buildStoredContractSelection } from './lut-contract'
import type { LUTColorProfile } from './registry'
import { inferLUTColorProfileHints } from './registry'
import type { LUTContractResolution, LUTContractSelection } from './types'

export interface ResolveLUTProfileInput {
  title: string
  sourceName?: string
  comments: string[]
}

function normalizeProfileText(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function compactProfileText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

const METADATA_FIELDS = {
  ROLE: 'role',
  INPUT_PROFILE: 'inputProfile',
  INPUT_GAMUT: 'inputGamut',
  INPUT_TRANSFER: 'inputTransfer',
  INPUT_RANGE: 'inputRange',
  OUTPUT_GAMUT: 'outputGamut',
  OUTPUT_TRANSFER: 'outputTransfer',
  OUTPUT_RANGE: 'outputRange',
} as const satisfies Record<string, keyof LUTContractSelection>

function resolveStructuredMetadataContract(
  comments: string[],
): LUTContractResolution | undefined {
  const fields: Partial<Record<keyof LUTContractSelection, string>> = {}
  const issues: string[] = []
  for (const comment of comments) {
    if (!comment.startsWith('LUMAFORGE_')) continue
    const equals = comment.indexOf('=')
    const tag = (equals < 0 ? comment : comment.slice(0, equals)).trim()
    const key = tag.slice('LUMAFORGE_'.length)
    if (!Object.hasOwn(METADATA_FIELDS, key)) {
      issues.push(`${tag} is not a recognized contract field.`)
      continue
    }
    const field = METADATA_FIELDS[key as keyof typeof METADATA_FIELDS]
    const value = equals < 0 ? '' : comment.slice(equals + 1).trim()
    if (Object.hasOwn(fields, field) && fields[field] !== value) {
      issues.push(`${tag} has conflicting declarations.`)
    }
    fields[field] = value
  }
  if (issues.length) return { kind: 'unknown', issues }
  if (!Object.keys(fields).length) return undefined
  const contract = buildStoredContractSelection(fields)
  if (contract.ok)
    return {
      kind: 'confirmed',
      confidence: 'metadata',
      contract: contract.value,
    }
  return {
    kind: 'unknown',
    issues: contract.issues.map((issue) => {
      const tag = Object.entries(METADATA_FIELDS).find(
        ([, field]) => field === issue.field,
      )?.[0]
      return tag ? `LUMAFORGE_${tag}: ${issue.message}` : issue.message
    }),
  }
}

function buildProfileSignature(input: {
  title: string
  sourceName?: string
  comments: string[]
}): string {
  return [input.sourceName, input.title, ...input.comments]
    .filter(Boolean)
    .join('\n')
}

function stripOutputSide(value: string): string {
  if (
    /\b(?:output|target|destination)\s+profile\s*[:=]/i.test(value) ||
    (/\bprofile\s*[:=]/i.test(value) &&
      !/\b(?:input|source|camera)\s+profile\s*[:=]/i.test(value))
  ) {
    return ''
  }

  const directionalMarker =
    value.match(/(?:^|[^a-z0-9])(?:to|for)(?=$|[^a-z0-9])/i) ??
    value.match(/(?:^|[^A-Za-z0-9])(?:to|To|TO|for|For|FOR)(?=[A-Z0-9])/)
  if (!directionalMarker || directionalMarker.index === undefined) return value
  return value.slice(0, directionalMarker.index)
}

function buildInputProfileInput(input: {
  title: string
  sourceName?: string
  comments: string[]
}): { title: string; sourceName?: string; comments: string[] } {
  const title = stripOutputSide(input.title).trim()
  const sourceName = input.sourceName
    ? stripOutputSide(input.sourceName).trim() || undefined
    : undefined
  const comments = input.comments
    .map((comment) => stripOutputSide(comment).trim())
    .filter((comment) => comment.length > 0)

  return { title, sourceName, comments }
}

function inferOutputAnnotation(
  signature: string,
): Partial<
  Pick<
    LUTColorProfile,
    'outputGamut' | 'outputTransfer' | 'outputRange' | 'role'
  >
> {
  const normalized = normalizeProfileText(signature)
  const compact = compactProfileText(signature)

  // A BT.2100 output signal on the BT.2020 primaries: PQ (HDR10, ST 2084)
  // or HLG, or Rec.2100 without its transfer, which the user still chooses.
  const hdrOutput = normalized.match(
    /\b(?:to|for)\s+(?:(?:rec|bt)\s*2100\s+)?(pq|hlg|hdr\s*10|st\s*2084)\b/,
  )?.[1]
  const compactHdrOutput = ['pq', 'hlg', 'hdr10', 'st2084'].find((marker) =>
    ['to', 'torec2100', 'tobt2100'].some((prefix) =>
      compact.includes(prefix + marker),
    ),
  )
  const hdrTransfer = hdrOutput ?? compactHdrOutput
  if (hdrTransfer) {
    return {
      role: 'combined-look-output',
      outputGamut: 'rec2020',
      outputTransfer: hdrTransfer === 'hlg' ? 'hlg' : 'pq',
      outputRange: 'full',
    }
  }
  if (
    /\b(?:to|for)\s+(?:rec|bt)\s*2100\b/.test(normalized) ||
    ['torec2100', 'tobt2100'].some((marker) => compact.includes(marker))
  ) {
    return {
      role: 'combined-look-output',
      outputGamut: 'rec2020',
      outputRange: 'full',
    }
  }

  if (
    /\b(?:to|for)\s+(?:rec\s*709|bt\s*709|bt\s*1886)\b/.test(normalized) ||
    /\b(?:bt\s*709|bt\s*1886)\b/.test(normalized) ||
    /\b(?:lc\s*709|709\s+type\s+a|wide\s*dr)\b/.test(normalized) ||
    [
      'torec709',
      'tobt709',
      'tobt1886',
      'bt709',
      'bt1886',
      'lc709',
      '709typea',
      'widedr',
    ].some((marker) => compact.includes(marker))
  ) {
    return {
      role: 'combined-look-output',
      outputGamut: 'srgb-rec709',
      outputTransfer: 'gamma24',
      outputRange: 'full',
    }
  }

  if (/\bto\s+v\s*log\b/.test(normalized) || compact.includes('tovlog')) {
    return {
      role: 'technical-output',
      outputGamut: 'v-gamut',
      outputTransfer: 'v-log',
      outputRange: 'unknown',
    }
  }

  if (/\bto\s+linear\b/.test(normalized) || compact.includes('tolinear')) {
    return {
      role: 'technical-output',
      outputTransfer: 'linear',
      outputRange: 'unknown',
    }
  }

  if (/\bto\s+cineon\b/.test(normalized) || compact.includes('tocineon')) {
    return {}
  }

  return {}
}

function hasUnsupportedOutputAnnotation(signature: string): boolean {
  const normalized = normalizeProfileText(signature)
  const compact = compactProfileText(signature)
  return (
    /\b(?:to|for)\s+(?:cineon|log\s*c)\b/.test(normalized) ||
    ['tocineon', 'forcineon', 'tologc', 'forlogc'].some((marker) =>
      compact.includes(marker),
    )
  )
}

function annotateProfileOutput(
  profile: LUTColorProfile,
  signature: string,
): LUTColorProfile {
  const outputAnnotation = inferOutputAnnotation(signature)
  if (Object.keys(outputAnnotation).length === 0) return profile

  return {
    ...profile,
    ...outputAnnotation,
  }
}

function uniqueProfiles(profiles: LUTColorProfile[]): LUTColorProfile[] {
  const seen = new Set<string>()
  const unique: LUTColorProfile[] = []

  for (const profile of profiles) {
    if (seen.has(profile.id)) continue
    seen.add(profile.id)
    unique.push(profile)
  }

  return unique
}

export function resolveLUTProfile(
  input: ResolveLUTProfileInput,
): LUTContractResolution {
  const signature = buildProfileSignature(input)

  const metadata = resolveStructuredMetadataContract(input.comments)
  if (metadata) return metadata

  const inputProfileInput = buildInputProfileInput(input)
  const recommendations = uniqueProfiles(
    inferLUTColorProfileHints(inputProfileInput).map((profile) =>
      annotateProfileOutput(profile, signature),
    ),
  )

  if (hasUnsupportedOutputAnnotation(signature)) {
    return { kind: 'unsupported-output', recommendations }
  }

  if (recommendations.length > 0) {
    return { kind: 'recommended', recommendations }
  }

  return { kind: 'unknown' }
}
