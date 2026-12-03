import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { ColorGraphIntent } from '@lumaforge/luma-color-runtime'
import {
  NEUTRAL_USER_COLOR_INTENT,
  parseCubeLUT,
} from '@lumaforge/luma-color-runtime'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LookEngine } from '~/lib/looks/look-engine'
import { createLookEngine } from '~/lib/looks/look-engine'
import type { LookLibrary } from '~/lib/looks/look-library'
import { openLookLibrary } from '~/lib/looks/look-library'
import { contractChoiceKey } from '~/lib/lut/profile-resolution'
import type { ResolvedOnlineLUTEntry } from '~/lib/profiles/catalog'
import {
  fetchCachedBytesWithLimit,
  fetchVerifiedCubeAsset,
} from '~/lib/profiles/fetch'

import type { ActiveLook } from '../../model/active-look'
import {
  createDeferredTestCubeFile,
  createTestCube,
} from '../../test-support/builders'
import {
  confirmedLookOf,
  isKept,
  lookContractState,
  lookPageState,
} from './active-look'
import { DEFAULT_LOOK_INTENSITY } from './look-strength'
import type { LookLoadContext } from './orchestrate-look-load'
import {
  chooseLookContract,
  clearActiveLook,
  keepActiveLook,
  loadLookFile,
  loadOnlineLook,
  openLibraryLook,
  reconcileActiveLook,
  removeLibraryLook,
  tryRecipe,
} from './orchestrate-look-load'
import type { RecipeDraft } from './recipe-draft'
import { newRecipeDraft, recipeDraftOf, recipeRequest } from './recipe-draft'

vi.mock('~/lib/profiles/fetch', () => ({
  createBrowserOnlineProfileCache: vi.fn(() => ({})),
  fetchVerifiedCubeAsset: vi.fn(),
  fetchCachedBytesWithLimit: vi.fn(),
}))

const SELECTIONS_KEY = 'lumaforge.lutProfileSelections.v1'
const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
const VLOG_TO_709 = {
  inputProfile: 'panasonic-vgamut-vlog',
  role: 'combined-look-output',
  inputGamut: 'v-gamut',
  inputTransfer: 'v-log',
  inputRange: 'full',
  outputGamut: 'srgb-rec709',
  outputTransfer: 'bt709',
  outputRange: 'full',
} as const

function cube(title: string, lines: string[] = []) {
  return [...lines, createTestCube(title)].join('\n')
}

function file(name: string, content: string | Uint8Array<ArrayBuffer>) {
  return new File([content], name)
}

/** A V-Log cube whose file name suggests its input but declares no contract. */
const vlogFile = () => file('vlog-look.cube', cube('VLog to Rec709'))

const neon = async (): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await readFile(
      resolve('packages/look-compiler/src/testing/neon-pink-and-blue.xmp'),
    ),
  )

const RECIPE = JSON.stringify({
  schema: 'lumaforge.recipe.v1',
  title: 'Warm',
  size: 5,
  control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
})

const opened: LookLibrary[] = []

/**
 * The orchestrator over a store of its own, the ingest rules in this thread,
 * and a library in a fresh IndexedDB unless `library` is false.
 */
async function harness({
  library = true,
  intensity = DEFAULT_LOOK_INTENSITY,
  engine = createLookEngine(),
}: {
  library?: boolean
  intensity?: number
  engine?: LookEngine
} = {}) {
  let active: ActiveLook | null = null
  let intent: ColorGraphIntent = { ...NEUTRAL_USER_COLOR_INTENT, intensity }
  let looks: LookLibrary | null = null
  if (library) {
    const opening = await openLookLibrary({
      engine,
      indexedDB: new IDBFactory(),
    })
    if (opening.kind !== 'open') throw new Error(opening.kind)
    looks = opening.library
    opened.push(looks)
  }
  const ctx: LookLoadContext = {
    store: {
      getActiveLook: () => active,
      setActiveLook: (next) => {
        active = next
      },
      setColorIntent: (value) => {
        intent = typeof value === 'function' ? value(intent) : value
      },
    },
    looks: {
      engine,
      access: async () =>
        looks ? { kind: 'open', library: looks } : { kind: 'unavailable' },
      library: async () => looks,
    },
    sequence: { current: 0 },
    services: {
      notify: vi.fn(),
      invalidateExportGraph: vi.fn(),
      canChangeLook: vi.fn(() => true),
    },
  }
  return {
    ctx,
    library: looks,
    active: () => active,
    intent: () => intent,
    stored: async () =>
      (await looks?.list())?.map((entry) => entry.lookSha256) ?? [],
  }
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(fetchVerifiedCubeAsset).mockReset()
  vi.mocked(fetchCachedBytesWithLimit).mockReset()
})

afterEach(() => {
  for (const library of opened.splice(0)) library.close()
  localStorage.clear()
})

const portraEntry: ResolvedOnlineLUTEntry = {
  id: 'portra',
  title: 'Warm Portra',
  sourceUrl: 'https://example.com/entries/portra.json',
  sourceType: 'catalog-entry',
  trustedContract: { role: 'display-look', inputProfile: 'display-srgb' },
  catalogUrl: 'https://example.com/catalog.json',
  version: '1.0.0',
  license: 'CC0-1.0',
  cube: {
    url: 'https://example.com/portra.cube',
    sha256: 'a'.repeat(64),
    bytes: 64,
  },
  tags: [],
}

describe('a look file', () => {
  it('goes into the library and applies at the default strength', async () => {
    const h = await harness({ intensity: 0.37 })

    await expect(
      loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx),
    ).resolves.toBe('loaded')

    const active = h.active()!
    expect(active).toMatchObject({
      origin: 'file',
      format: 'cube',
      title: 'Display',
      size: 17,
      source: { kind: 'file', filename: 'display.cube', format: 'cube' },
      state: { kind: 'look', contract: { inputProfile: 'display-srgb' } },
    })
    expect(active.libraryId).toBe(confirmedLookOf(active)!.lookSha256)
    expect(await h.stored()).toEqual([active.libraryId])
    expect(h.intent().intensity).toBe(DEFAULT_LOOK_INTENSITY)
    expect(h.ctx.services.invalidateExportGraph).toHaveBeenCalledOnce()
    expect(h.ctx.services.notify).toHaveBeenCalledWith({
      kind: 'loaded',
      title: 'Display',
      gridSize: 17,
    })
  })

  it('waits for a contract as a candidate the library never sees', async () => {
    const h = await harness()

    await loadLookFile(vlogFile(), h.ctx)

    expect(h.active()).toMatchObject({
      libraryId: null,
      declared: { kind: 'recommended' },
      state: { kind: 'unconfirmed' },
    })
    expect(lookContractState(h.active()!).suggestions.length).toBeGreaterThan(0)
    expect(await h.stored()).toEqual([])
  })

  it('is confirmed by the contract an earlier build stored for the same cube', async () => {
    const content = cube('VLog to Rec709')
    const key = contractChoiceKey(parseCubeLUT(content), content)
    localStorage.setItem(SELECTIONS_KEY, JSON.stringify({ [key]: VLOG_TO_709 }))
    const h = await harness()

    await loadLookFile(file('vlog-look.cube', content), h.ctx)

    expect(h.active()).toMatchObject({
      state: {
        kind: 'look',
        contract: VLOG_TO_709,
        record: { provenance: { contract_source: 'user' } },
      },
    })
    expect(await h.stored()).toEqual([h.active()!.libraryId])
    // Nothing writes the old store.
    expect(JSON.parse(localStorage.getItem(SELECTIONS_KEY)!)).toEqual({
      [key]: VLOG_TO_709,
    })
  })

  it('leaves a malformed declaration to the user, whatever was stored', async () => {
    const content = cube('Malformed', [
      '# LUMAFORGE_ROLE=display-look',
      '# LUMAFORGE_INPUT_PROFILE=display-srgb',
      '# LUMAFORGE_OUTPUT_RANGE=',
    ])
    const key = contractChoiceKey(parseCubeLUT(content), content)
    localStorage.setItem(SELECTIONS_KEY, JSON.stringify({ [key]: VLOG_TO_709 }))
    const h = await harness()

    await loadLookFile(file('malformed.cube', content), h.ctx)

    expect(h.active()).toMatchObject({
      declared: {
        kind: 'unknown',
        issues: expect.arrayContaining([
          expect.stringContaining('LUMAFORGE_OUTPUT_RANGE'),
        ]),
      },
      state: { kind: 'unconfirmed' },
    })
  })

  it('opens the look the library holds from the same bytes', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(
      { ...VLOG_TO_709, id: VLOG_TO_709.inputProfile, label: '', aliases: [] },
      h.ctx,
    )
    await keepActiveLook(h.ctx)
    const confirmed = h.active()!
    expect(confirmed.libraryId).not.toBeNull()

    clearActiveLook(h.ctx)
    await loadLookFile(vlogFile(), h.ctx)

    expect(h.active()).toMatchObject({
      libraryId: confirmed.libraryId,
      state: { kind: 'look', contract: VLOG_TO_709 },
    })
  })

  it('shows a declared contract the look rules refuse, with their reason', async () => {
    const h = await harness()

    await loadLookFile(
      file(
        'linear.cube',
        cube('Linear', [
          '# LUMAFORGE_ROLE=technical-output',
          '# LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
          '# LUMAFORGE_OUTPUT_GAMUT=rec2020',
          '# LUMAFORGE_OUTPUT_TRANSFER=linear',
          '# LUMAFORGE_OUTPUT_RANGE=full',
        ]),
      ),
      h.ctx,
    )

    expect(h.active()).toMatchObject({
      libraryId: null,
      state: {
        kind: 'refused',
        contract: { outputTransfer: 'linear' },
        refusal: { issues: [{ code: 'output-transfer-linear' }] },
      },
    })
    expect(await h.stored()).toEqual([])
  })

  it('reads a Camera Raw profile and a recipe under the contract their format fixes', async () => {
    const h = await harness()

    await loadLookFile(file('neon.xmp', await neon()), h.ctx)
    expect(lookContractState(h.active()!).fixed).toBe(true)
    expect(h.active()).toMatchObject({
      format: 'adobe-xmp',
      source: { format: 'adobe-xmp', filename: 'neon.xmp' },
      state: { kind: 'look' },
    })

    await loadLookFile(file('warm.json', RECIPE), h.ctx)
    expect(lookContractState(h.active()!).fixed).toBe(true)
    expect(h.active()).toMatchObject({
      format: 'recipe',
      title: 'Warm',
      source: { format: 'recipe', filename: 'warm.json' },
      state: { kind: 'look' },
    })
    expect(await h.stored()).toHaveLength(2)
  })

  it('names a file it cannot read and keeps the look it had', async () => {
    const h = await harness()
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    const before = h.active()

    await expect(
      loadLookFile(file('notes.txt', 'not a look'), h.ctx),
    ).resolves.toBe('failed')
    await expect(
      loadLookFile(file('broken.cube', 'LUT_3D_SIZE 17\n0 0 0\n'), h.ctx),
    ).resolves.toBe('failed')

    expect(h.ctx.services.notify).toHaveBeenCalledWith({
      kind: 'unsupported-format',
    })
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'load-failed',
      message: expect.stringContaining('expected 4913 entries'),
    })
    expect(h.active()).toBe(before)
  })

  it('stays a candidate while the library cannot open', async () => {
    const h = await harness({ library: false })

    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)

    expect(h.active()).toMatchObject({
      libraryId: null,
      state: { kind: 'look' },
    })
  })

  it('waits while an export holds the preview', async () => {
    const h = await harness()
    vi.mocked(h.ctx.services.canChangeLook).mockReturnValue(false)

    await expect(
      loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx),
    ).resolves.toBe('aborted')

    expect(h.active()).toBeNull()
    expect(h.ctx.services.notify).not.toHaveBeenCalled()
  })
})

describe('a contract choice', () => {
  const vlogProfile = {
    ...VLOG_TO_709,
    id: VLOG_TO_709.inputProfile,
    label: 'V-Log to Rec.709',
    aliases: [],
  }

  it('tries a contract on a file candidate without storing it, keeping its strength', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.37 }))

    expect(await chooseLookContract(vlogProfile, h.ctx)).toBe(true)

    const active = h.active()!
    expect(active.state).toMatchObject({ kind: 'look', contract: VLOG_TO_709 })
    expect(active.declared.kind).toBe('recommended')
    expect(active.libraryId).toBeNull()
    expect(isKept(active)).toBe(false)
    expect(await h.stored()).toEqual([])
    expect(h.intent().intensity).toBe(0.37)
  })

  it('is stored by Keep: a candidate is added, a changed library look replaced unless files were compiled from it', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(vlogProfile, h.ctx)

    expect(await keepActiveLook(h.ctx)).toBe(true)
    const first = h.active()!.libraryId
    expect(isKept(h.active()!)).toBe(true)
    expect(await h.stored()).toEqual([first])
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'kept',
      title: h.active()!.title,
      compiledLookStays: false,
    })

    // Another contract is a trial on the library look it would replace.
    await chooseLookContract(
      { ...vlogProfile, outputTransfer: 'srgb' as const },
      h.ctx,
    )
    expect(h.active()!.libraryId).toBe(first)
    expect(isKept(h.active()!)).toBe(false)
    expect(await h.stored()).toEqual([first])

    await keepActiveLook(h.ctx)
    const second = h.active()!.libraryId
    expect(second).not.toBe(first)
    expect(await h.stored()).toEqual([second])
    // A kept look has nothing more to keep.
    expect(await keepActiveLook(h.ctx)).toBe(false)

    // A look artifacts were compiled from stays beside the next contract.
    const library = (await h.ctx.looks.library())!
    await library.recordCompilation({
      artifact_sha256: 'b'.repeat(64),
      report_sha256: 'a'.repeat(64),
      look_sha256: second!,
      target_id: 'panasonic-lumix-cube',
      filename: 'VLOG.CUBE',
    })
    await chooseLookContract(vlogProfile, h.ctx)
    await keepActiveLook(h.ctx)
    const third = h.active()!.libraryId
    expect((await h.stored()).toSorted()).toEqual([second, third].toSorted())
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'kept',
      title: h.active()!.title,
      compiledLookStays: true,
    })
  })

  it('shows a contract the look rules refuse and leaves the library as it was', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(vlogProfile, h.ctx)
    await keepActiveLook(h.ctx)
    const kept = h.active()!.libraryId

    await chooseLookContract(
      {
        ...vlogProfile,
        role: 'technical-output' as const,
        outputGamut: 'rec2020' as const,
        outputTransfer: 'linear' as const,
      },
      h.ctx,
    )

    expect(h.active()).toMatchObject({
      libraryId: kept,
      state: { kind: 'refused', contract: { outputTransfer: 'linear' } },
    })
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(await h.stored()).toEqual([kept])
  })

  it('names a profile that does not make a contract, and changes nothing', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    const before = h.active()

    await chooseLookContract('not-a-profile', h.ctx)
    await chooseLookContract(
      {
        ...vlogProfile,
        role: 'scene-creative' as const,
        outputGamut: undefined,
      },
      h.ctx,
    )

    expect(h.active()).toBe(before)
    expect(h.ctx.services.notify).toHaveBeenCalledWith({
      kind: 'incomplete-contract',
      profileId: 'not-a-profile',
    })
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'incomplete-contract',
      profileId: vlogProfile.id,
    })
  })

  it('says so when the worker fails under it, and keeps the look', async () => {
    const engine = createLookEngine()
    let fail = false
    const failing: LookEngine = {
      ...engine,
      async ingest(request) {
        if (fail) throw new Error('The look worker stopped.')
        return engine.ingest(request)
      },
    }
    const h = await harness({ library: false, engine: failing })
    await loadLookFile(vlogFile(), h.ctx)
    const before = h.active()
    fail = true

    await chooseLookContract(vlogProfile, h.ctx)

    expect(h.active()).toBe(before)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'load-failed',
      message: 'The look worker stopped.',
    })
  })

  it('lands nothing once an export holds the preview', async () => {
    const h = await harness({ library: false })
    await loadLookFile(vlogFile(), h.ctx)
    const before = h.active()
    vi.mocked(h.ctx.services.invalidateExportGraph).mockClear()
    vi.mocked(h.ctx.services.canChangeLook).mockReturnValue(false)

    await chooseLookContract(vlogProfile, h.ctx)

    expect(h.active()).toBe(before)
    expect(h.ctx.services.invalidateExportGraph).not.toHaveBeenCalled()
  })

  it('lands only when it is the newest choice for the look still active', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const engine = createLookEngine()
    const slowEngine: LookEngine = {
      ...engine,
      async ingest(request) {
        if (request.contract?.outputTransfer === 'srgb') await held
        return engine.ingest(request)
      },
    }
    const h = await harness({ library: false, engine: slowEngine })
    await loadLookFile(vlogFile(), h.ctx)

    const slow = chooseLookContract(
      { ...vlogProfile, outputTransfer: 'srgb' as const },
      h.ctx,
    )
    await chooseLookContract(vlogProfile, h.ctx)
    release()
    await slow
    expect(h.active()?.state).toMatchObject({ contract: VLOG_TO_709 })

    // A choice whose look was replaced meanwhile lands nowhere.
    const late = chooseLookContract(
      { ...vlogProfile, outputTransfer: 'srgb' as const },
      h.ctx,
    )
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    await late
    expect(h.active()?.title).toBe('Display')
  })
})

describe('an authored recipe', () => {
  const warm: RecipeDraft = {
    title: 'Warm skin',
    size: 33,
    points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
  }

  it('starts a fresh recipe as a candidate at full strength, writing nothing, and Keep adds it', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    expect(await tryRecipe(newRecipeDraft('New recipe'), true, h.ctx)).toBe(
      true,
    )
    const active = h.active()!
    expect(active).toMatchObject({
      format: 'recipe',
      title: 'New recipe',
      libraryId: null,
    })
    expect(recipeDraftOf(active)).toEqual(newRecipeDraft('New recipe'))
    expect(h.intent().intensity).toBe(1)
    // The cube waits for a contract; nothing is stored.
    expect(await h.stored()).toEqual([])
    expect(h.ctx.services.notify).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'loaded', title: 'New recipe' }),
    )

    expect(await keepActiveLook(h.ctx)).toBe(true)
    expect(isKept(h.active()!)).toBe(true)
    expect(await h.stored()).toEqual([h.active()!.libraryId])
  })

  it('tries an edit of the active recipe keeping its strength and the library look Keep replaces', async () => {
    const h = await harness()
    await tryRecipe(newRecipeDraft('New recipe'), true, h.ctx)
    await keepActiveLook(h.ctx)
    const kept = h.active()!.libraryId
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.5 }))

    expect(await tryRecipe(warm, false, h.ctx)).toBe(true)
    const edited = h.active()!
    expect(recipeDraftOf(edited)).toEqual(warm)
    expect(edited.libraryId).toBe(kept)
    expect(isKept(edited)).toBe(false)
    expect(h.intent().intensity).toBe(0.5)

    expect(await keepActiveLook(h.ctx)).toBe(true)
    expect(await h.stored()).toEqual([h.active()!.libraryId])
  })

  it('stands changed after a rename, which keeps the look, until Keep stores the new name and bytes in its place', async () => {
    const h = await harness()
    await tryRecipe(warm, true, h.ctx)
    await keepActiveLook(h.ctx)
    const kept = h.active()!.state
    if (kept.kind !== 'look') throw new Error(kept.kind)

    expect(await tryRecipe({ ...warm, title: 'Warmer' }, false, h.ctx)).toBe(
      true,
    )
    const renamed = h.active()!
    // The same look, from other bytes: not what the library holds.
    expect(renamed.state).toMatchObject({
      record: { look_sha256: kept.record.look_sha256 },
    })
    expect(lookPageState(renamed).standing).toBe('changed')

    expect(await keepActiveLook(h.ctx)).toBe(true)
    expect(isKept(h.active()!)).toBe(true)
    expect(await h.stored()).toEqual([kept.record.look_sha256])
    const exported = await h.library!.exportLook(kept.record.look_sha256)
    expect(exported?.source.filename).toBe('Warmer.json')
  })

  it('writes nothing over a look the library keeps from other bytes, and says so', async () => {
    const h = await harness()
    await tryRecipe(warm, true, h.ctx)
    await keepActiveLook(h.ctx)
    const [first] = await h.stored()

    // A fresh recipe with the same points is the same look.
    await tryRecipe({ ...warm, title: 'Twin' }, true, h.ctx)
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'already-kept',
      title: 'Warm skin',
    })
    expect(h.active()).toMatchObject({ title: 'Twin', libraryId: null })

    // A kept recipe edited into it: neither record changes.
    await tryRecipe(
      {
        ...warm,
        title: 'Other',
        points: [{ source: [0.8, 0.6, 0.5], target: [0.7, 0.6, 0.5] }],
      },
      true,
      h.ctx,
    )
    await keepActiveLook(h.ctx)
    const other = h.active()!.libraryId
    await tryRecipe({ ...warm, title: 'Other' }, false, h.ctx)
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'already-kept',
      title: 'Warm skin',
    })
    expect(lookPageState(h.active()!).standing).toBe('changed')
    expect(h.active()!.libraryId).toBe(other)
    expect((await h.stored()).sort()).toEqual([first, other].sort())
    expect((await h.library!.exportLook(first))?.source.filename).toBe(
      'Warm skin.json',
    )

    // Or into the very document the first is: still neither changes.
    await tryRecipe(warm, false, h.ctx)
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'already-kept',
      title: 'Warm skin',
    })
    expect((await h.stored()).sort()).toEqual([first, other].sort())
  })

  it('leaves a fresh recipe the library already keeps, byte for byte, a candidate', async () => {
    const h = await harness()
    await tryRecipe(newRecipeDraft('New recipe'), true, h.ctx)
    await keepActiveLook(h.ctx)
    const [first] = await h.stored()
    await tryRecipe(newRecipeDraft('New recipe'), true, h.ctx)
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'already-kept',
      title: 'New recipe',
    })
    expect(h.active()!.libraryId).toBeNull()
    // Its edits keep it a recipe of its own: Keep adds them beside the first.
    await tryRecipe(warm, false, h.ctx)
    expect(await keepActiveLook(h.ctx)).toBe(true)
    expect(await h.stored()).toContain(first)
    expect(await h.stored()).toHaveLength(2)
  })

  it('stays a candidate when a file brings a look the library keeps from other bytes, and Keep says so', async () => {
    const h = await harness()
    await tryRecipe(warm, true, h.ctx)
    await keepActiveLook(h.ctx)
    const [first] = await h.stored()
    const twin = new File(
      [
        new TextDecoder().decode(
          recipeRequest({ ...warm, title: 'Twin' }).bytes,
        ),
      ],
      'Twin.json',
    )
    expect(await loadLookFile(twin, h.ctx)).toBe('loaded')
    expect(h.active()).toMatchObject({ title: 'Twin', libraryId: null })
    expect(lookPageState(h.active()!).standing).toBe('candidate')
    expect(await keepActiveLook(h.ctx)).toBe(false)
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'already-kept',
      title: 'Warm skin',
    })
    expect(await h.stored()).toEqual([first])
    expect((await h.library!.exportLook(first))?.source.filename).toBe(
      'Warm skin.json',
    )
  })

  it('lands an edit only while its recipe is still the active look and the request the newest', async () => {
    const h = await harness()
    await tryRecipe(newRecipeDraft('New recipe'), true, h.ctx)
    const first = tryRecipe(warm, false, h.ctx)
    const second = tryRecipe({ ...warm, title: 'Warmer' }, false, h.ctx)
    expect(await first).toBe(false)
    expect(await second).toBe(true)
    expect(h.active()!.title).toBe('Warmer')

    // Another look took the page: an edit of the recipe no longer lands.
    const late = tryRecipe(warm, false, h.ctx)
    await loadLookFile(vlogFile(), h.ctx)
    expect(await late).toBe(false)
    expect(h.active()!.format).toBe('cube')
    // And there is no recipe to edit.
    expect(await tryRecipe(warm, false, h.ctx)).toBe(false)
  })
})

describe('an online entry', () => {
  const entry = portraEntry

  it('is tried as a candidate under its catalog contract, never stored', async () => {
    vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })
    const h = await harness({ intensity: 0.4 })

    await expect(loadOnlineLook(entry, undefined, h.ctx)).resolves.toBe(
      'loaded',
    )

    // Named by its entry, not by the cube's TITLE.
    expect(h.active()).toMatchObject({
      origin: 'online',
      libraryId: null,
      title: 'Warm Portra',
      source: {
        kind: 'catalog',
        entry_id: 'portra',
        catalog_url: 'https://example.com/catalog.json',
      },
      state: {
        kind: 'look',
        record: { provenance: { contract_source: 'catalog' } },
      },
    })
    expect(h.intent().intensity).toBe(DEFAULT_LOOK_INTENSITY)

    // A contract choice on it is a trial.
    await chooseLookContract(
      {
        ...VLOG_TO_709,
        id: VLOG_TO_709.inputProfile,
        label: '',
        aliases: [],
      },
      h.ctx,
    )
    expect(h.active()).toMatchObject({
      origin: 'online',
      libraryId: null,
      state: {
        kind: 'look',
        contract: VLOG_TO_709,
        record: { provenance: { contract_source: 'user' } },
      },
    })
    expect(await h.stored()).toEqual([])

    // Kept, it records its entry and the contract the user chose.
    await keepActiveLook(h.ctx)
    const kept = h.active()!
    expect(await h.stored()).toEqual([kept.libraryId])
    const reopened = await h.library!.open(kept.libraryId!)
    expect(reopened).toMatchObject({
      kind: 'look',
      record: {
        provenance: {
          source: { kind: 'catalog', entry_id: 'portra' },
          contract_source: 'user',
        },
      },
    })
  })

  it("is kept under its catalog contract as the catalog's", async () => {
    vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })
    const h = await harness()
    await loadOnlineLook(entry, undefined, h.ctx)

    await keepActiveLook(h.ctx)

    const opened = await h.library!.open(h.active()!.libraryId!)
    expect(opened).toMatchObject({
      record: { provenance: { contract_source: 'catalog' } },
    })
  })

  it('refuses a catalog contract that does not apply', async () => {
    vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })
    const h = await harness()

    await expect(
      loadOnlineLook(
        {
          ...entry,
          trustedContract: {
            role: 'combined-look-output',
            inputProfile: 'panasonic-vgamut-vlog',
          },
        },
        undefined,
        h.ctx,
      ),
    ).resolves.toBe('failed')

    expect(h.ctx.services.notify).toHaveBeenCalledWith({
      kind: 'unsupported-contract',
    })
    expect(h.active()).toBeNull()
  })

  it('reads a direct .cube URL as the file its URL names, confirmed by the contract an earlier build stored, never stored', async () => {
    const content = cube('VLog to Rec709')
    const key = contractChoiceKey(parseCubeLUT(content), content)
    localStorage.setItem(SELECTIONS_KEY, JSON.stringify({ [key]: VLOG_TO_709 }))
    const progress = vi.fn()
    vi.mocked(fetchCachedBytesWithLimit).mockImplementation(
      async (_url, options) => {
        options?.onProgress?.(10, 20)
        return new TextEncoder().encode(content)
      },
    )
    const h = await harness()

    await expect(
      loadOnlineLook(
        {
          id: 'direct',
          title: 'Direct look',
          sourceType: 'direct-cube',
          sourceUrl: 'https://example.com/looks/vlog-look.cube',
          cube: {
            url: 'https://example.com/looks/vlog-look.cube',
            sha256: 'a'.repeat(64),
          },
          tags: [],
        },
        { onProgress: progress },
        h.ctx,
      ),
    ).resolves.toBe('loaded')

    expect(progress).toHaveBeenCalledWith(10, 20)
    expect(h.active()).toMatchObject({
      origin: 'online',
      libraryId: null,
      source: { kind: 'file', format: 'cube', filename: 'vlog-look.cube' },
      state: { kind: 'look', contract: VLOG_TO_709 },
    })
    expect(await h.stored()).toEqual([])
  })

  it('lands nothing once its request is aborted', async () => {
    const download = Promise.withResolvers<{
      bytes: Uint8Array
      sha256: null
    }>()
    vi.mocked(fetchVerifiedCubeAsset).mockReturnValue(download.promise)
    const h = await harness()
    const controller = new AbortController()

    const load = loadOnlineLook(entry, { signal: controller.signal }, h.ctx)
    controller.abort()
    download.resolve({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })

    await expect(load).resolves.toBe('aborted')
    expect(h.active()).toBeNull()
    expect(h.ctx.services.notify).not.toHaveBeenCalled()
  })
})

describe('a library look', () => {
  it('opens as the kept active look with its source, and tries contracts on it', async () => {
    const h = await harness()
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    const id = h.active()!.libraryId!
    clearActiveLook(h.ctx)
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.2 }))

    await expect(openLibraryLook(id, h.ctx)).resolves.toBe('loaded')

    const opened = h.active()!
    expect(opened).toMatchObject({
      origin: 'file',
      libraryId: id,
      title: 'Display',
      request: { filename: 'display.cube', format: 'cube' },
    })
    expect(isKept(opened)).toBe(true)
    expect(h.intent().intensity).toBe(DEFAULT_LOOK_INTENSITY)
    expect(new TextDecoder().decode(opened.request.bytes)).toContain(
      'TITLE "Display"',
    )
  })

  it('leaves the page a candidate when it is removed from the library', async () => {
    const h = await harness()
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    const id = h.active()!.libraryId!

    expect(await removeLibraryLook(id, h.ctx)).toBe(true)

    expect(await h.stored()).toEqual([])
    expect(h.active()).toMatchObject({ libraryId: null, title: 'Display' })
    expect(h.active()!.state.kind).toBe('look')
  })

  it('keeps a reopened look again, after a Remove, with the provenance it had', async () => {
    vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })
    const h = await harness()
    const reKept = async () => {
      const id = h.active()!.libraryId!
      clearActiveLook(h.ctx)
      await openLibraryLook(id, h.ctx)
      await removeLibraryLook(id, h.ctx)
      await keepActiveLook(h.ctx)
      const opened = await h.library!.open(h.active()!.libraryId!)
      if (opened.kind !== 'look') throw new Error(opened.kind)
      return opened.record.provenance.contract_source
    }

    // A contract the file declares stays the file's.
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    expect(await reKept()).toBe('file-metadata')

    // A catalog look kept under the user's contract stays the user's.
    await loadOnlineLook(portraEntry, undefined, h.ctx)
    await chooseLookContract(
      { ...VLOG_TO_709, id: VLOG_TO_709.inputProfile, label: '', aliases: [] },
      h.ctx,
    )
    await keepActiveLook(h.ctx)
    expect(await reKept()).toBe('user')
  })

  it('says so when the library cannot keep or open looks', async () => {
    const h = await harness({ library: false })
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)

    expect(await keepActiveLook(h.ctx)).toBe(false)
    await expect(openLibraryLook('0'.repeat(64), h.ctx)).resolves.toBe('failed')
    expect(h.ctx.services.notify).toHaveBeenLastCalledWith({
      kind: 'library-unavailable',
    })
  })
})

describe('the page and the library', () => {
  it('leaves a kept look on the page as it is when its entry is chosen again', async () => {
    const h = await harness()
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    const id = h.active()!.libraryId!
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.3 }))
    const before = h.active()

    await expect(openLibraryLook(id, h.ctx)).resolves.toBe('loaded')

    expect(h.active()).toBe(before)
    expect(h.intent().intensity).toBe(0.3)
  })

  it('makes the active look a candidate once the library no longer holds it', async () => {
    const h = await harness()
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    const id = h.active()!.libraryId!

    reconcileActiveLook(await h.library!.list(), h.ctx.store)
    expect(h.active()!.libraryId).toBe(id)

    // Another tab removes it.
    await h.library!.remove(id)
    reconcileActiveLook(await h.library!.list(), h.ctx.store)
    expect(h.active()).toMatchObject({ libraryId: null, title: 'Display' })
  })
})

describe('the request sequence', () => {
  it('lets a clear drop a load still reading, and only the newest Keep land on the page', async () => {
    const h = await harness()
    const { file: pending, finishRead } = createDeferredTestCubeFile(
      'Late',
      'late.cube',
    )
    const late = loadLookFile(pending, h.ctx)
    clearActiveLook(h.ctx)
    finishRead()
    await expect(late).resolves.toBe('aborted')
    expect(h.active()).toBeNull()

    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(
      { ...VLOG_TO_709, id: VLOG_TO_709.inputProfile, label: '', aliases: [] },
      h.ctx,
    )
    const keeping = keepActiveLook(h.ctx)
    // A newer request lands first: Keep is the user's write and still
    // stores, while the page stays with the newer look.
    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    await expect(keeping).resolves.toBe(false)
    expect(h.active()?.title).toBe('Display')
    expect(await h.stored()).toHaveLength(2)
  })
})

describe('clearing the look', () => {
  it('returns the strength to the default and invalidates only a look it removed', async () => {
    const h = await harness()
    clearActiveLook(h.ctx)
    expect(h.ctx.services.invalidateExportGraph).not.toHaveBeenCalled()

    await loadLookFile(file('display.cube', cube('Display', DISPLAY)), h.ctx)
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.2 }))
    vi.mocked(h.ctx.services.invalidateExportGraph).mockClear()

    clearActiveLook(h.ctx)

    expect(h.active()).toBeNull()
    expect(h.intent().intensity).toBe(DEFAULT_LOOK_INTENSITY)
    expect(h.ctx.services.invalidateExportGraph).toHaveBeenCalledOnce()
  })
})
