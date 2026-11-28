import { canonicalizeJson, sha256Hex } from '@lumaforge/render-engine/manifest'

const encoder = new TextEncoder()

export function canonicalDigest(value: unknown): string {
  return sha256Hex(encoder.encode(canonicalizeJson(value)))
}
