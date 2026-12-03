import type { FidelityReproduction } from '@lumaforge/look-compiler'

import type { MessageKey } from '~/lib/i18n'

import type { VerifyOutcome } from './verify-look-file'

/** What a verification says of a file taken from the look: the status, and the sentence that explains it. */
export const VERIFY_STATUS_COPY: Record<
  FidelityReproduction['status'],
  { readonly label: MessageKey; readonly line: MessageKey }
> = {
  match: {
    label: 'raw.look.verify.status.match',
    line: 'raw.look.verify.line.match',
  },
  borderline: {
    label: 'raw.look.verify.status.borderline',
    line: 'raw.look.verify.line.borderline',
  },
  mismatch: {
    label: 'raw.look.verify.status.mismatch',
    line: 'raw.look.verify.line.mismatch',
  },
}

/** Why a verification measured nothing. */
export function verifyRefusalCopy(
  outcome: Exclude<VerifyOutcome, { kind: 'verified' }>,
): MessageKey {
  if (outcome.kind === 'unavailable')
    return outcome.reason === 'library'
      ? 'raw.look.verify.needsLibrary'
      : 'raw.look.compile.refused.missing'
  switch (outcome.reason) {
    case 'rebuild':
      return 'raw.look.compile.refused.rebuild'
    case 'unrecognized':
      return 'raw.look.verify.refused.unrecognized'
    case 'unreadable':
      return 'raw.look.verify.refused.unreadable'
    case 'unsupported-input':
      return 'raw.look.verify.refused.unsupported'
  }
}
