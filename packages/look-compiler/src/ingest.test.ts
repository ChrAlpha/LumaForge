// @vitest-environment node
import { readFile } from 'node:fs/promises'

import { sha256Hex } from '@lumaforge/render-engine/manifest'
import { describe, expect, it } from 'vitest'

import type { LookFileFormat, ParsedLookSource } from './ingest'
import {
  inspectLookSource,
  isLookRecordText,
  lookFileFormat,
  maxLookSourceBytes,
  parseLookSource,
  rebuildLook,
  resolveLookSource,
} from './ingest'
import { maxAdobeXmpBytes } from './targets/adobe-xmp-packet'

const encoder = new TextEncoder()

function cube(lines: string[], size = 17): string {
  const rows: string[] = []
  const last = size - 1
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        rows.push(`${r / last} ${g / last} ${b / last}`)
  return [...lines, `LUT_3D_SIZE ${size}`, ...rows].join('\n')
}

async function parse(
  text: string | Uint8Array,
  filename: string,
  format: LookFileFormat,
): Promise<ParsedLookSource> {
  const bytes = typeof text === 'string' ? encoder.encode(text) : text
  const parsed = await parseLookSource(
    { filename, sha256: sha256Hex(bytes), bytes },
    format,
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  return parsed.value
}

const metadata = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
const recipe = JSON.stringify({
  schema: 'lumaforge.recipe.v1',
  title: 'Warm',
  size: 5,
  control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
})
const neon = () =>
  readFile(new URL('./testing/neon-pink-and-blue.xmp', import.meta.url))

describe('lookFileFormat', () => {
  it('takes a declared format, then the XMP prefix, then the extension', async () => {
    const value = (
      filename: string,
      options?: Parameters<typeof lookFileFormat>[1],
    ) => {
      const outcome = lookFileFormat(filename, options)
      return outcome.ok ? outcome.value : outcome.refusal.code
    }
    expect(value('look.cube')).toBe('cube')
    expect(value('look.cube', { declared: 'lumix-cube' })).toBe('lumix-cube')
    expect(value('payload.bin', { prefix: await neon() })).toBe('adobe-xmp')
    // Without bytes, a name proves nothing: the reading surface decides.
    expect(value('profile.xmp')).toBe('format-unsupported')
    expect(value('profile.xmp', { prefix: encoder.encode('TITLE "x"') })).toBe(
      'format-unsupported',
    )
    expect(value('warm.json')).toBe('recipe')
    expect(value('warm.recipe', { declared: 'recipe' })).toBe('recipe')
    expect(value('notes.txt')).toBe('format-unsupported')
    expect(value('look.cube', { declared: 'np3' })).toBe('format-unsupported')
  })

  it('bounds only the formats that declare a size limit', () => {
    expect(maxLookSourceBytes('adobe-xmp')).toBe(maxAdobeXmpBytes)
    expect(maxLookSourceBytes('cube')).toBeNull()
    expect(maxLookSourceBytes('recipe')).toBeNull()
  })
})

describe('parse, resolve and inspect', () => {
  it('confirms a cube from its metadata and records file metadata as the contract source', async () => {
    const parsed = await parse(cube(metadata), 'display.cube', 'cube')
    const resolved = resolveLookSource(parsed)
    if (!resolved.ok) throw new Error(resolved.refusal.message)
    expect(resolved.value.record.provenance).toMatchObject({
      source: { kind: 'file', format: 'cube', filename: 'display.cube' },
      contract_source: 'file-metadata',
    })
    // The contract it was built under, naming the declared input profile.
    expect(resolved.value.contract).toEqual({
      role: 'display-look',
      inputProfile: 'display-srgb',
      inputGamut: 'srgb-rec709',
      inputTransfer: 'srgb',
      inputRange: 'full',
    })
    const inspected = inspectLookSource(parsed)
    expect(inspected.ok && inspected.value).toMatchObject({
      format: 'cube',
      size: 17,
      validationErrors: [],
      resolution: { kind: 'confirmed' },
      record: { look_sha256: resolved.value.record.look_sha256 },
    })
  })

  it('reports an unconfirmed cube and resolves the same parse under each supplied contract', async () => {
    const parsed = await parse(
      cube(['TITLE "V-Log to Rec709"']),
      'plain.cube',
      'cube',
    )
    const inspected = inspectLookSource(parsed)
    if (!inspected.ok) throw new Error(inspected.refusal.message)
    expect(inspected.value).toMatchObject({
      record: null,
      validationErrors: [],
      resolution: { kind: 'recommended' },
    })
    expect(inspected.value.candidates.length).toBeGreaterThan(0)
    for (const candidate of inspected.value.candidates)
      expect(candidate.inputProfile).toEqual(expect.any(String))
    expect(resolveLookSource(parsed)).toMatchObject({
      ok: false,
      refusal: { code: 'contract-incomplete' },
    })
    const display = resolveLookSource(parsed, {
      contract: { role: 'display-look', inputProfile: 'display-srgb' },
    })
    const technical = resolveLookSource(parsed, {
      contract: {
        role: 'technical-output',
        inputProfile: 'display-srgb',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
    if (!display.ok || !technical.ok) throw new Error('resolve')
    expect(display.value.record.provenance.contract_source).toBe('user')
    expect(technical.value.contract).toMatchObject({
      role: 'technical-output',
      inputProfile: 'display-srgb',
      outputTransfer: 'srgb',
    })
    expect(display.value.record.look_sha256).not.toBe(
      technical.value.record.look_sha256,
    )
    expect(
      resolveLookSource(parsed, { contract: { role: 'display-look' } }),
    ).toMatchObject({ ok: false, refusal: { code: 'contract-invalid' } })
  })

  it('fixes the contract of a Camera Raw profile and a recipe, refusing a change', async () => {
    const xmp = await parse(await neon(), 'neon.xmp', 'adobe-xmp')
    const recipeSource = await parse(recipe, 'warm.json', 'recipe')
    for (const parsed of [xmp, recipeSource]) {
      const own = resolveLookSource(parsed)
      if (!own.ok) throw new Error(own.refusal.message)
      expect(own.value.record.provenance.contract_source).toBe('format-rule')
      expect(own.value.contract.role).toBe('display-look')
      expect(
        resolveLookSource(parsed, {
          contract: { role: 'display-look', outputGamut: 'display-p3' },
        }),
      ).toMatchObject({
        ok: false,
        refusal: { code: 'contract-conflict', candidates: [expect.anything()] },
      })
    }
    const inspected = inspectLookSource(recipeSource)
    expect(inspected.ok && inspected.value).toMatchObject({
      format: 'recipe',
      contractSource: 'format-rule',
      title: 'Warm',
      size: 5,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
    })
  })

  it('refuses an unsupported output from metadata with its resolution, and from a contract with its issues', async () => {
    const cineon = await parse(
      cube(['TITLE "Sony S-Log3 to Cineon"']),
      'cineon.cube',
      'cube',
    )
    expect(resolveLookSource(cineon)).toMatchObject({
      ok: false,
      refusal: {
        code: 'unsupported-output',
        resolution: { kind: 'unsupported-output' },
      },
    })
    const plain = await parse(cube(['TITLE "x"']), 'x.cube', 'cube')
    const linear = resolveLookSource(plain, {
      contract: {
        role: 'combined-look-output',
        inputProfile: 'sony-sgamut3cine-slog3',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'linear',
        outputRange: 'full',
      },
    })
    expect(linear).toMatchObject({
      ok: false,
      refusal: {
        code: 'unsupported-output',
        issues: [expect.objectContaining({ code: 'output-transfer-linear' })],
        // The complete contract the look rules refused.
        contract: {
          inputProfile: 'sony-sgamut3cine-slog3',
          outputTransfer: 'linear',
        },
      },
    })
    // An unresolved contract is not one the look rules refused.
    expect(resolveLookSource(cineon)).not.toHaveProperty('refusal.contract')
  })

  it('reads a LUMIX cube under its own rules', async () => {
    const parsed = await parse(
      cube(['TITLE "Card"', '#LUMIXPHOTOSTYLE VLOG'], 2),
      'CARD.CUBE',
      'cube',
    )
    expect(parsed.format).toBe('lumix-cube')
    expect(resolveLookSource(parsed)).toMatchObject({
      ok: false,
      refusal: {
        code: 'contract-incomplete',
        resolution: { kind: 'recommended' },
      },
    })
    const vlog = resolveLookSource(parsed, {
      contract: {
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
        outputRange: 'full',
      },
    })
    if (!vlog.ok) throw new Error(vlog.refusal.message)
    expect(vlog.value.record.provenance).toMatchObject({
      source: { format: 'lumix-cube' },
      contract_source: 'format-rule',
    })
    expect(vlog.value.look.contract.input).toEqual({
      gamut: 'v-gamut',
      transfer: 'v-log',
      range: 'full',
    })
    const styled = await parse(
      cube(['TITLE "Style"', '#LUMIXPHOTOSTYLE STD'], 2),
      'STYLE.CUBE',
      'cube',
    )
    const display = resolveLookSource(styled, {
      contract: { role: 'display-look', inputProfile: 'display-srgb' },
    })
    if (!display.ok) throw new Error(display.refusal.message)
    expect(display.value.record.provenance).toMatchObject({
      authored_for: 'panasonic-photo-style',
      contract_source: 'user',
    })
  })

  it('carries the reader issue code and refuses an oversized packet', async () => {
    const outcome = (
      bytes: Uint8Array,
      filename: string,
      format: LookFileFormat,
    ) => parseLookSource({ filename, sha256: '0'.repeat(64), bytes }, format)
    const grayscale = new TextDecoder()
      .decode(await neon())
      .replace(
        'crs:ConvertToGrayscale="False"',
        'crs:ConvertToGrayscale="True"',
      )
    expect(
      await outcome(encoder.encode(grayscale), 'gray.xmp', 'adobe-xmp'),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'parse-failed', issue: 'unsupported-crs-properties' },
    })
    expect(
      await outcome(
        encoder.encode(cube(['TITLE "Card"', '#LUMIXPHOTOSTYLE BAD'], 2)),
        'BAD.CUBE',
        'lumix-cube',
      ),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'parse-failed', issue: 'lumix-photo-style-invalid' },
    })
    expect(
      await outcome(
        new Uint8Array(maxAdobeXmpBytes + 1),
        'big.xmp',
        'adobe-xmp',
      ),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'format-unsupported', maxBytes: maxAdobeXmpBytes },
    })
  })

  it('refuses a look record, a malformed recipe and a malformed table by code', async () => {
    const source = (text: string, filename: string, format: LookFileFormat) =>
      parseLookSource(
        { filename, sha256: '0'.repeat(64), bytes: encoder.encode(text) },
        format,
      )
    const record = JSON.stringify({ schema: 'lumaforge.look.v1' })
    expect(isLookRecordText(record)).toBe(true)
    expect(await source(record, 'look.json', 'recipe')).toMatchObject({
      ok: false,
      refusal: { code: 'look-record' },
    })
    expect(
      await source('{"schema":"lumaforge.recipe.v1"}', 'bad.json', 'recipe'),
    ).toMatchObject({
      ok: false,
      refusal: {
        code: 'parse-failed',
        issues: [expect.stringMatching(/^control_points: /)],
      },
    })
    expect(
      await source('LUT_3D_SIZE 2\n0 0 0', 'short.cube', 'cube'),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'parse-failed' },
    })
  })
})

describe('rebuildLook', () => {
  async function stored(
    text: string | Uint8Array,
    filename: string,
    format: LookFileFormat,
    contract?: Parameters<typeof resolveLookSource>[1],
  ) {
    const parsed = await parse(text, filename, format)
    const resolved = resolveLookSource(parsed, contract)
    if (!resolved.ok) throw new Error(resolved.refusal.message)
    return { parsed, record: resolved.value.record }
  }

  it('rebuilds every format from its source, a legal range included', async () => {
    const cases = [
      await stored(cube(metadata), 'display.cube', 'cube'),
      await stored(cube([]), 'legal.cube', 'cube', {
        contract: {
          role: 'technical-output',
          inputProfile: 'display-srgb',
          inputRange: 'legal',
          outputGamut: 'srgb-rec709',
          outputTransfer: 'srgb',
          outputRange: 'legal',
        },
      }),
      await stored(await neon(), 'neon.xmp', 'adobe-xmp'),
      await stored(recipe, 'warm.json', 'recipe'),
      await stored(
        cube(['TITLE "Card"', '#LUMIXPHOTOSTYLE VLOG'], 2),
        'CARD.CUBE',
        'cube',
        {
          contract: {
            role: 'combined-look-output',
            outputGamut: 'srgb-rec709',
            outputTransfer: 'srgb',
            outputRange: 'full',
          },
        },
      ),
    ]
    expect(cases[1].record.identity.contract.input.range).toBe('legal')
    for (const { parsed, record } of cases) {
      const rebuilt = await rebuildLook(record, parsed)
      if (!rebuilt.ok) throw new Error(rebuilt.refusal.message)
      expect(rebuilt.value.record).toBe(record)
      expect(rebuilt.value.parsed.format).toBe(parsed.format)
      expect(rebuilt.value.contract.role).toBe(record.identity.contract.role)
    }
  })

  it('refuses other bytes and a record whose identity the source no longer gives', async () => {
    const { parsed, record } = await stored(
      cube(metadata),
      'display.cube',
      'cube',
    )
    const other = encoder.encode(cube([...metadata, '# changed']))
    expect(
      await rebuildLook(record, {
        filename: 'display.cube',
        sha256: sha256Hex(other),
        bytes: other,
      }),
    ).toMatchObject({
      ok: false,
      refusal: {
        code: 'source-mismatch',
        expectedSha256: parsed.sha256,
        actualSha256: sha256Hex(other),
      },
    })
    expect(
      await rebuildLook({ ...record, look_sha256: '0'.repeat(64) }, parsed),
    ).toMatchObject({ ok: false, refusal: { code: 'identity-mismatch' } })
  })

  it('records a catalog source in place of the file', async () => {
    const parsed = await parse(cube(metadata), 'entry.cube', 'cube')
    const source = {
      kind: 'catalog',
      catalog_url: null,
      entry_url: 'https://example.com/entry.json',
      entry_id: 'warm',
      entry_version: '1',
      asset_sha256: parsed.sha256,
      license: 'CC0-1.0',
    } as const
    const file = resolveLookSource(parsed)
    const kept = resolveLookSource(parsed, { source })
    if (!file.ok || !kept.ok) throw new Error('resolve')
    expect(kept.value.record.provenance.source).toEqual(source)
    expect(kept.value.record.provenance.contract_source).toBe('file-metadata')
    expect(kept.value.record.look_sha256).toBe(file.value.record.look_sha256)
    const rebuilt = await rebuildLook(kept.value.record, parsed)
    expect(rebuilt.ok).toBe(true)
    // A catalog contract is the catalog's, and a title names the asset.
    const titled = await parse(cube(['TITLE "Asset"']), 'Warm Portra', 'cube')
    const supplied = resolveLookSource(titled, {
      source: { ...source, asset_sha256: titled.sha256 },
      title: 'Portra 400',
      contract: { role: 'display-look', inputProfile: 'display-srgb' },
    })
    if (!supplied.ok) throw new Error(supplied.refusal.message)
    expect(supplied.value.record.provenance.contract_source).toBe('catalog')
    // The entry names the look, whatever title its asset declares.
    expect(supplied.value.record.title).toBe('Portra 400')
    // A contract the user chose over the catalog's is the user's.
    const chosen = resolveLookSource(titled, {
      source: { ...source, asset_sha256: titled.sha256 },
      contract: { role: 'display-look', inputProfile: 'display-srgb' },
      contractFrom: 'user',
    })
    if (!chosen.ok) throw new Error(chosen.refusal.message)
    expect(chosen.value.record.provenance.contract_source).toBe('user')
    expect(chosen.value.record.look_sha256).toBe(
      supplied.value.record.look_sha256,
    )
    expect(await rebuildLook(supplied.value.record, titled)).toMatchObject({
      ok: false,
      refusal: { code: 'format-unsupported' },
    })
    expect(
      await rebuildLook(supplied.value.record, titled, { format: 'cube' }),
    ).toMatchObject({ ok: true })
  })
})
