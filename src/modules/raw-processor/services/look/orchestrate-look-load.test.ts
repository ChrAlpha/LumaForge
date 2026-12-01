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
import { createTestCube } from '../../test-support/builders'
import { confirmedLookOf, lookContractState } from './active-look'
import { DEFAULT_LOOK_INTENSITY } from './look-strength'
import type { LookLoadContext } from './orchestrate-look-load'
import {
  chooseLookContract,
  clearActiveLook,
  loadLookFile,
  loadOnlineLook,
} from './orchestrate-look-load'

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
    looks: { engine, library: async () => looks },
    choices: { current: 0 },
    services: {
      notify: vi.fn(),
      invalidateExportGraph: vi.fn(),
      canApplyLoadedLut: vi.fn(() => true),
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
    vi.mocked(h.ctx.services.canApplyLoadedLut).mockReturnValue(false)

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

  it('confirms a file candidate into the library and keeps its strength', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    h.ctx.store.setColorIntent((prev) => ({ ...prev, intensity: 0.37 }))

    await chooseLookContract(vlogProfile, h.ctx)

    const active = h.active()!
    expect(active.state).toMatchObject({ kind: 'look', contract: VLOG_TO_709 })
    expect(active.declared.kind).toBe('recommended')
    expect(await h.stored()).toEqual([active.libraryId])
    expect(h.intent().intensity).toBe(0.37)
  })

  it('replaces the library look it changes', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(vlogProfile, h.ctx)
    const first = h.active()!.libraryId

    await chooseLookContract(
      { ...vlogProfile, outputTransfer: 'srgb' as const },
      h.ctx,
    )

    const second = h.active()!.libraryId
    expect(second).not.toBe(first)
    expect(await h.stored()).toEqual([second])
  })

  it('shows a contract the look rules refuse and leaves the library as it was', async () => {
    const h = await harness()
    await loadLookFile(vlogFile(), h.ctx)
    await chooseLookContract(vlogProfile, h.ctx)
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
    vi.mocked(h.ctx.services.canApplyLoadedLut).mockReturnValue(false)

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

describe('an online entry', () => {
  const entry: ResolvedOnlineLUTEntry = {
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

  it('is tried as a candidate under its catalog contract, never stored', async () => {
    vi.mocked(fetchVerifiedCubeAsset).mockResolvedValue({
      bytes: new TextEncoder().encode(createTestCube('Portra')),
      sha256: null,
    })
    const h = await harness({ intensity: 0.4 })

    await expect(loadOnlineLook(entry, undefined, h.ctx)).resolves.toBe(
      'loaded',
    )

    expect(h.active()).toMatchObject({
      origin: 'online',
      libraryId: null,
      title: 'Portra',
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
      state: { kind: 'look', contract: VLOG_TO_709 },
    })
    expect(await h.stored()).toEqual([])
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
