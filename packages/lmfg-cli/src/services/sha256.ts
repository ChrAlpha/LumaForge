import { createHash } from 'node:crypto'

/** Lowercase hex SHA-256 of `bytes`, digested natively by Node. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
