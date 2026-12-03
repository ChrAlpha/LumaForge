import { vi } from 'vitest'

import { lookPageState } from '../../services/look/active-look'
import { testActiveLook } from '../../test-support/builders'
import type { MobileLookControls } from './MobileLookDeck'

/**
 * The mobile look controls with every command a spy: no look, an empty open
 * library, and Strength refused for want of a look. `lookTitle` stands for
 * an active look under that title whose contract resolves, as the provider
 * would hand it on.
 */
export function mobileLookControlsFixture({
  lookTitle,
  ...overrides
}: Partial<MobileLookControls> & {
  lookTitle?: string
} = {}): MobileLookControls {
  const page = lookTitle
    ? lookPageState(testActiveLook({ title: lookTitle }))
    : null
  return {
    stage: 'photo',
    page,
    library: { status: 'ready', entries: [] },
    disabled: false,
    onLookLoad: vi.fn(),
    onLookOpen: vi.fn(),
    onLookClear: vi.fn(),
    onLookKeep: vi.fn(),
    onLookRemove: vi.fn(),
    onLookExport: vi.fn(),
    onLookCompile: vi.fn(),
    onLookVerify: vi.fn(),
    onRecipeStart: vi.fn(),
    onRecipeEdit: vi.fn(),
    onRecipeSample: vi.fn(() => null),
    onCompiledTake: vi.fn(),
    onCompiledCardWrite: vi.fn(),
    lookContract: null,
    previewLookReason: null,
    onLookContractTry: vi.fn(),
    onlineLutSources: undefined,
    onIntensityChange: vi.fn(),
    strength: page
      ? { available: true, reason: null }
      : { available: false, reason: 'no-look' },
    ...overrides,
  }
}
