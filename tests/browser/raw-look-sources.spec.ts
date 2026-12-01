import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

import type { LookFileFormat } from '../../packages/look-compiler/src/ingest'
import {
  parseLookSource,
  resolveLookSource,
} from '../../packages/look-compiler/src/ingest'
import type { UncheckedContractSelection } from '../../packages/luma-color-runtime/src/lut-contract'
import { mapProfileLUTContract } from '../../packages/luma-color-runtime/src/lut-contract'
import { AUDIT_CATALOG_URL, serveAuditCatalog } from './support/catalog'
import {
  createCube,
  downloadManifest,
  LOOK_FILE_INPUT,
  recordedContract,
  sha256,
  storedLookContracts,
} from './support/files'
import { gateRawFixture, PUBLIC_DNG } from './support/fixtures'
import {
  exportFullResolution,
  gpuCanvas,
  isChromium,
  loadRaw,
  openLab,
  restoreButton,
} from './support/lab'

/**
 * The look the shared ingest rules give these bytes: the rules `lmfg look
 * ingest` reads a file through, so its `look_sha256` is the CLI's.
 */
async function ingestedLook(
  bytes: Uint8Array,
  filename: string,
  format: LookFileFormat,
  contract?: UncheckedContractSelection,
) {
  const parsed = await parseLookSource(
    { filename, sha256: sha256(Buffer.from(bytes)), bytes },
    format,
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const resolved = resolveLookSource(parsed.value, { contract })
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  return resolved.value.record
}

/** Keep the look under trial; the look page then says it is kept. */
async function keep(page: Page) {
  await page.locator('[data-raw-look-action="keep"]').click()
  await expect(page.locator('[data-raw-look-standing="kept"]')).toBeVisible()
}

async function addLookFile(page: Page, name: string, bytes: Uint8Array) {
  await page
    .locator(LOOK_FILE_INPUT)
    .first()
    .setInputFiles({
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(bytes),
    })
}

/** Export at full resolution and read the sealed manifest back. */
async function exportManifest(page: Page) {
  await exportFullResolution(page)
  const { manifest } = await downloadManifest(page)
  // The next look lands only on a restored preview.
  await restoreButton(page).click()
  await expect(gpuCanvas(page)).toBeVisible({ timeout: 90_000 })
  return manifest
}

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]

test('exports a look from every source format, each recorded as its source and identified as the CLI does', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'The desktop export runs on Chromium')
  testInfo.setTimeout(900_000)
  const raw = gateRawFixture(testInfo, PUBLIC_DNG)
  await serveAuditCatalog(page)
  await openLab(page, testInfo, { surface: 'desktop' })
  await page.goto(`/raw?luts=${encodeURIComponent(AUDIT_CATALOG_URL)}`)
  await loadRaw(page, raw)

  const encoder = new TextEncoder()
  const cube = encoder.encode([...DISPLAY, createCube('Plain Cube')].join('\n'))
  // The tag sits directly below TITLE.
  const [cardTitle, ...cardTable] = createCube(
    'Card Look',
    (value) => value,
    9,
  ).split('\n')
  const lumix = encoder.encode(
    [cardTitle, '#LUMIXPHOTOSTYLE VLOG', ...cardTable].join('\n'),
  )
  const xmp = new Uint8Array(
    await readFile(
      resolve('packages/look-compiler/src/testing/neon-pink-and-blue.xmp'),
    ),
  )
  const recipe = encoder.encode(
    JSON.stringify({
      schema: 'lumaforge.recipe.v1',
      title: 'Warm Recipe',
      size: 9,
      control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
    }),
  )
  const lumixOutput = {
    role: 'combined-look-output',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'srgb',
    outputRange: 'full',
  } as const

  const files: Array<{
    name: string
    bytes: Uint8Array
    format: LookFileFormat
    contract?: UncheckedContractSelection
    choose?: () => Promise<void>
  }> = [
    { name: 'plain.cube', bytes: cube, format: 'cube' },
    {
      name: 'CARD.CUBE',
      bytes: lumix,
      format: 'lumix-cube',
      contract: lumixOutput,
      // A V-Log card fixes its input; its output is the user's.
      choose: async () => {
        await page
          .getByRole('button', { name: 'Choose output' })
          .click({ timeout: 60_000 })
        const browser = page.getByRole('dialog', {
          name: 'LUT contract browser',
        })
        await browser.getByRole('searchbox').fill('Display sRGB')
        await browser
          .getByRole('button', { name: 'Use Display sRGB as LUT output' })
          .click({ timeout: 60_000 })
        await expect(browser).toHaveCount(0)
      },
    },
    { name: 'neon.xmp', bytes: xmp, format: 'adobe-xmp' },
    { name: 'warm.json', bytes: recipe, format: 'recipe' },
  ]
  for (const look of files) {
    await addLookFile(page, look.name, look.bytes)
    if (look.choose) {
      await look.choose()
      await keep(page)
    }
    await expect(page.getByText('LUT input:')).toBeVisible({ timeout: 60_000 })
    const manifest = await exportManifest(page)
    const expected = await ingestedLook(
      look.bytes,
      look.name,
      look.format,
      look.contract,
    )
    expect(manifest.look).toEqual({
      look_sha256: expected.look_sha256,
      source: {
        kind: 'file',
        format: look.format,
        filename: look.name,
        sha256: sha256(Buffer.from(look.bytes)),
      },
    })
  }

  // A catalog entry is tried under its catalog's contract and recorded as
  // that entry.
  await page
    .getByRole('button', { name: 'Open Catalog from example.com' })
    .click()
  await page
    .getByRole('dialog', { name: 'Catalog from example.com LUTs' })
    .getByRole('button', { name: 'Load Audit Rec.709 Print' })
    .click()
  await expect(page.getByText('LUT input:')).toBeVisible({ timeout: 60_000 })
  const manifest = await exportManifest(page)
  const catalogCube = encoder.encode(createCube('Catalog Fixture'))
  const contract = mapProfileLUTContract({
    intent: 'combined-look-output',
    input: { gamut: 's-gamut3-cine', transfer: 's-log3', range: 'full' },
    output: { gamut: 'rec709', transfer: 'gamma24', range: 'legal' },
  })
  if (!contract.ok) throw new Error('catalog contract')
  const expected = await ingestedLook(
    catalogCube,
    'Audit Rec.709 Print',
    'cube',
    contract.value,
  )
  expect(manifest.look).toEqual({
    look_sha256: expected.look_sha256,
    source: {
      kind: 'catalog',
      catalog_url: AUDIT_CATALOG_URL,
      entry_url: 'https://example.com/entries/audit-rec709.json',
      entry_id: 'audit-rec709',
      entry_version: '1.0.0',
      license: 'CC0-1.0',
      asset_sha256: sha256(Buffer.from(catalogCube)),
    },
  })
  // The library keeps the files the user brought, not the entry tried.
  expect(await storedLookContracts(page)).toHaveLength(files.length)
})

test('keeps a confirmed contract through a reload, in the look library', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'The desktop rail runs on Chromium')
  testInfo.setTimeout(240_000)
  const raw = gateRawFixture(testInfo, PUBLIC_DNG)
  const bytes = new TextEncoder().encode(createCube('QuuxZaf'))
  const name = 'Panasonic VLog to Rec709.cube'
  await openLab(page, testInfo, { surface: 'desktop' })
  await loadRaw(page, raw)
  await addLookFile(page, name, bytes)
  const apply = page.getByRole('button', { name: 'Use this contract' })
  await apply.click()
  await expect(apply).toBeHidden()
  // The contract is a trial until Keep stores it.
  expect(await storedLookContracts(page)).toEqual([])
  await keep(page)
  const confirmed = recordedContract({
    role: 'combined-look-output',
    inputGamut: 'v-gamut',
    inputTransfer: 'v-log',
    inputRange: 'full',
    outputGamut: 'srgb-rec709',
    outputTransfer: 'gamma24',
    outputRange: 'full',
  })
  await expect.poll(() => storedLookContracts(page)).toEqual([confirmed])

  await page.reload()
  await loadRaw(page, raw)
  await addLookFile(page, name, bytes)

  // The same bytes open the look the library keeps: confirmed, nothing to
  // choose, and nothing stored twice.
  await expect(page.getByText('Panasonic V-Gamut / V-Log')).toBeVisible({
    timeout: 60_000,
  })
  await expect(apply).toHaveCount(0)
  expect(await storedLookContracts(page)).toEqual([confirmed])
})
