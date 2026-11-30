import { readFile } from 'node:fs/promises'

import type { RegisteredCompileTarget } from '@lumaforge/look-compiler'
import {
  canonicalLumixCardFilename,
  panasonicLumixCube as target,
} from '@lumaforge/look-compiler'

import { LmfgError } from '../protocol/errors'
import { publishImmutableFile } from '../workspace/atomic-fs'
import { workspacePaths } from '../workspace/paths'

export interface CardNameClaim {
  readonly filename: string
  readonly sha256: string
  /** The target whose card delivery assigned the name. */
  readonly target: RegisteredCompileTarget
}

export async function readCardNameClaim(
  root: string,
  name: string,
): Promise<CardNameClaim | null> {
  const filename = canonicalLumixCardFilename(name)
  if (!filename) return null
  const path = workspacePaths.compiledName(root, target.id, filename)
  let sha256: string
  try {
    sha256 = (await readFile(path, 'utf8')).trimEnd()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  if (!/^[a-f0-9]{64}$/.test(sha256))
    throw new LmfgError('schema.invalid', {
      message: 'Invalid artifact digest in card name claim.',
      details: { path },
    })
  return { filename, sha256, target }
}

export async function claimCardName(
  root: string,
  filename: string,
  sha256: string,
) {
  await publishImmutableFile(
    workspacePaths.compiledName(root, target.id, filename),
    `${sha256}\n`,
  )
  const claim = await readCardNameClaim(root, filename)
  return claim?.sha256 === sha256 ? claim : null
}
