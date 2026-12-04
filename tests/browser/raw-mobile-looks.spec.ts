import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

import {
  ContractFileSchema,
  contractFileSelection,
} from '../../packages/look-compiler/src/contract-file'
import {
  parseLookSource,
  resolveLookSource,
} from '../../packages/look-compiler/src/ingest'
import { AUDIT_CATALOG_URL, serveAuditCatalog } from './support/catalog'
import { createCube, sha256, storedLookContracts } from './support/files'
import { gateRawFixture, PUBLIC_DNG } from './support/fixtures'
import {
  deck,
  exportAction,
  exportFullResolution,
  isChromium,
  keepFromFooter,
  loadRaw,
  lookStrip,
  moveAwayFromToasts,
  openLab,
  openTool,
} from './support/lab'

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]

const sheet = (page: Page) => page.locator('[data-mobile-looks-view]')
const yourLooks = (page: Page) =>
  sheet(page).getByRole('region', { name: 'Your looks' })
const stripLooks = (page: Page) =>
  lookStrip(page).getByRole('group', { name: 'Your looks' })
const action = (page: Page, name: string) =>
  sheet(page).locator(`[data-raw-look-action="${name}"]`)
const standing = (page: Page) => sheet(page).locator('[data-raw-look-standing]')

const SHEET_CATALOG_URL = 'https://looks.example.org/catalog.json'

/**
 * A two-look catalog the Looks sheet can add, list in full and load from:
 * each entry a display look whose contract its entry declares, and whose
 * entry document names it otherwise than the listing does, as deployed
 * catalogs do.
 */
async function serveSheetCatalog(page: Page) {
  const documents = new Map<string, string>()
  const rows = ['Dune Matte', 'Harbor Teal'].map((title, index) => {
    const id = title.toLowerCase().replace(' ', '-')
    const cube = createCube(title, (value) => value * (0.6 + index * 0.1))
    const row = {
      id,
      kind: 'lut',
      version: '1.0.0',
      title,
      family: 'Sheet',
      license: 'CC0-1.0',
      redistributionAllowed: true,
      primaryAsset: {
        url: `https://looks.example.org/${id}.cube`,
        role: 'cube-lut',
        mediaType: 'application/x-cube-lut',
        sha256: sha256(cube),
        size: Buffer.byteLength(cube),
        title,
      },
      entryUrl: `https://looks.example.org/entries/${id}.json`,
    }
    documents.set(
      row.entryUrl,
      JSON.stringify({
        ...row,
        title: `${title} 33grid v1.00`,
        schemaVersion: 1,
        format: 'cube',
        lut: {
          intent: 'display-look',
          input: { gamut: 'srgb-rec709', transfer: 'srgb', range: 'full' },
        },
      }),
    )
    documents.set(row.primaryAsset.url, cube)
    return row
  })
  documents.set(
    SHEET_CATALOG_URL,
    JSON.stringify({ schemaVersion: 1, entries: rows }),
  )
  await page.route('https://looks.example.org/**', async (route) => {
    const body = documents.get(route.request().url())
    await route.fulfill(
      body === undefined
        ? { status: 404, body: 'not found' }
        : {
            contentType: route.request().url().endsWith('.cube')
              ? 'text/plain'
              : 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body,
          },
    )
  })
}

async function importLook(page: Page, name: string, text: string) {
  await page.locator('[data-mobile-look-import-input]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  })
}

/** The look on the photo's page: its strip tile, tapped again. */
async function openPage(page: Page, title: string) {
  await lookStrip(page)
    .getByRole('button', { name: `Open the page of ${title}` })
    .click()
  await expect(sheet(page)).toHaveAttribute('data-mobile-looks-view', 'look')
  // A solid plate: neither the photo nor the deck under it shows through.
  const surface = await sheet(page).evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      image: style.backgroundImage,
      backdrop:
        style.backdropFilter ||
        style.getPropertyValue('-webkit-backdrop-filter') ||
        'none',
    }
  })
  expect(surface.image).toContain('gradient')
  expect(surface.image).not.toMatch(/\/\s*0?\.\d/)
  expect(surface.backdrop).toBe('none')
}

/**
 * The sheet's header sits under the toasts' top stack once the look's page
 * fills the sheet, and an expanded stack covers it. The pointer leaves the
 * stack and the toasts run out before the header takes a tap.
 */
async function tapSheetHeader(page: Page, name: string) {
  await moveAwayFromToasts(page)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 15_000,
  })
  await page.getByRole('button', { name }).click()
}

async function closeSheet(page: Page) {
  await tapSheetHeader(page, 'Close your looks')
  await expect(sheet(page)).toHaveCount(0)
}

/** A phone with a RAW open on the Look tool. */
async function phoneWithRaw(
  page: Page,
  testInfo: Parameters<typeof openLab>[1],
  path = '/raw',
) {
  testInfo.setTimeout(300_000)
  const raw = gateRawFixture(testInfo, PUBLIC_DNG)
  await openLab(page, testInfo, { surface: 'mobile', path })
  await loadRaw(page, raw)
  await openTool(page, 'Look')
  await expect(lookStrip(page)).toBeVisible()
}

test('keeps a look on the phone: kept on add, tried until Keep, reopened, its contract changed and kept, removed', async ({
  page,
}, testInfo) => {
  await phoneWithRaw(page, testInfo)

  // A declared contract is kept as the file is imported.
  await importLook(
    page,
    'warm.cube',
    [...DISPLAY, createCube('Warm')].join('\n'),
  )
  await expect(
    stripLooks(page).getByRole('button', { name: 'Open the page of Warm' }),
  ).toBeVisible()
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)

  // A file waiting for a contract opens it in the deck; the choice is a trial.
  await importLook(page, 'Panasonic VLog to Rec709.cube', createCube('Plain'))
  const input = page.getByRole('region', { name: 'Plain: input' })
  await expect(input).toBeVisible({ timeout: 60_000 })
  await input
    .getByRole('group', { name: 'Recommended input' })
    .getByRole('button')
    .first()
    .click()
  await expect(lookStrip(page)).toBeVisible()
  await expect(
    lookStrip(page)
      .getByRole('group', { name: 'Not kept' })
      .getByRole('button', { name: 'Open the page of Plain' }),
  ).toBeVisible()
  expect(await storedLookContracts(page)).toHaveLength(1)
  await keepFromFooter(page)
  await expect.poll(() => storedLookContracts(page)).toHaveLength(2)

  // A second tap on the look opens its page; Change contract hands the deck
  // its contract view, with the photo in view.
  await openPage(page, 'Plain')
  await expect(standing(page)).toHaveText('Kept')
  await expect(sheet(page).getByRole('heading', { level: 2 })).toHaveText(
    'Plain',
  )
  // The page's Compile section puts this button in the toasts' lane; a
  // toast that lands under the pointer as the sheet closes holds the stack
  // open, so the toasts run out first.
  await moveAwayFromToasts(page)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 15_000,
  })
  await sheet(page).getByRole('button', { name: 'Change LUT contract' }).click()
  await expect(sheet(page)).toHaveCount(0)
  const editor = page.getByRole('region', { name: 'Plain: input' })
  await expect(editor).toBeVisible()
  await editor.getByLabel('Search LUT contract').fill('Panasonic V-Gamut')
  await editor
    .locator('[data-raw-mobile-lut="contract-list"]')
    .getByRole('button', {
      name: 'Use Panasonic V-Gamut / V-Log as LUT input',
      exact: true,
    })
    .click()
  const output = page.getByRole('region', { name: 'Plain: output' })
  await output.getByLabel('Search LUT contract').fill('Display P3')
  await output
    .locator('[data-raw-mobile-lut="contract-list"]')
    .getByRole('button', {
      name: 'Use Display P3 / sRGB as LUT output',
      exact: true,
    })
    .click()
  await expect(lookStrip(page)).toBeVisible()
  await openPage(page, 'Plain')
  await expect(standing(page)).toHaveText('Changed')
  expect(await storedLookContracts(page)).toHaveLength(2)
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  // Keeping it replaced the look it was opened as.
  await expect
    .poll(() => storedLookContracts(page))
    .toContainEqual(
      expect.objectContaining({
        output: expect.objectContaining({ gamut: 'display-p3' }),
      }),
    )
  expect(await storedLookContracts(page)).toHaveLength(2)
  await closeSheet(page)

  // A kept look opens from the strip.
  await stripLooks(page).getByRole('button', { name: 'Warm' }).click()
  await openPage(page, 'Warm')
  await expect(standing(page)).toHaveText('Kept')

  // Removed, it stays on the photo as a candidate.
  await action(page, 'remove').click()
  await expect(standing(page)).toHaveText('Not kept')
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)
  await closeSheet(page)
  await expect(
    lookStrip(page)
      .getByRole('group', { name: 'Not kept' })
      .getByRole('button', { name: 'Open the page of Warm' }),
  ).toBeVisible()
})

test('exports a kept look from its page as its source and a contract file that ingest reads back', async ({
  page,
}, testInfo) => {
  await phoneWithRaw(page, testInfo)
  const text = [...DISPLAY, createCube('Export Me')].join('\n')
  // No spaces: WebKit saves a download with them replaced.
  await importLook(page, 'Export_Me.cube', text)
  await openPage(page, 'Export Me')
  await expect(standing(page)).toHaveText('Kept')
  const lookSha256 = await sheet(page)
    .locator('[data-raw-look-fact="identity"] span[title]')
    .getAttribute('title')

  const downloads: Array<{ name: string; path: string }> = []
  page.on('download', async (download) => {
    downloads.push({
      name: download.suggestedFilename(),
      path: (await download.path())!,
    })
  })
  await action(page, 'export').click()
  await expect.poll(() => downloads.length).toBe(2)
  const source = downloads.find((file) => file.name === 'Export_Me.cube')!
  const contract = downloads.find(
    (file) => file.name === 'Export_Me.cube.contract.json',
  )!
  const bytes = new Uint8Array(await readFile(source.path))
  expect(Buffer.from(bytes).toString('utf8')).toBe(text)
  const parsed = await parseLookSource(
    { filename: source.name, sha256: sha256(Buffer.from(bytes)), bytes },
    'cube',
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const resolved = resolveLookSource(parsed.value, {
    contract: contractFileSelection(
      ContractFileSchema.parse(
        JSON.parse(await readFile(contract.path, 'utf8')),
      ),
    ),
  })
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  expect(resolved.value.record.look_sha256).toBe(lookSha256)
})

test('keeps a catalog entry tried from the Looks sheet under its catalog name', async ({
  page,
}, testInfo) => {
  await serveAuditCatalog(page)
  await phoneWithRaw(
    page,
    testInfo,
    `/raw?luts=${encodeURIComponent(AUDIT_CATALOG_URL)}`,
  )
  await page.getByRole('button', { name: 'Looks', exact: true }).click()
  await expect(sheet(page)).toHaveAttribute(
    'data-mobile-looks-view',
    'overview',
  )
  // The catalogs sit under the user's looks in the same sheet.
  await expect(yourLooks(page)).toBeVisible()
  await expect(
    sheet(page).getByRole('heading', { name: 'Catalogs' }),
  ).toBeVisible()
  await closeSheet(page)

  // A catalog entry tapped on the strip is tried, named by its entry.
  await lookStrip(page)
    .getByRole('button', { name: 'Audit Rec.709 Print' })
    .click()
  await openPage(page, 'Audit Rec.709 Print')
  await expect(standing(page)).toHaveText('Not kept')
  expect(await storedLookContracts(page)).toEqual([])
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)
  await tapSheetHeader(page, 'Back to your looks')
  await expect(
    yourLooks(page).getByRole('button', { name: /^Audit Rec\.709 Print/ }),
  ).toContainText('Kept')
})

test('adds a catalog in the Looks sheet, lists it in full and loads a look from it onto the photo', async ({
  page,
}, testInfo) => {
  await serveSheetCatalog(page)
  await phoneWithRaw(page, testInfo)
  await page.getByRole('button', { name: 'Looks', exact: true }).click()
  await sheet(page).getByLabel('Online LUT source URL').fill(SHEET_CATALOG_URL)
  await sheet(page).getByRole('button', { name: 'Add LUT source' }).click()
  const all = sheet(page).getByRole('button', { name: /^All 2 LUTs from / })
  await expect(all).toBeVisible({ timeout: 30_000 })
  await all.click()
  await expect(sheet(page)).toHaveAttribute('data-mobile-looks-view', 'catalog')
  await sheet(page).getByRole('button', { name: 'Load Harbor Teal' }).click()

  // The look lands on the photo, and the sheet gets out of its way.
  await expect(sheet(page)).toHaveCount(0)
  await expect(
    lookStrip(page).getByRole('button', {
      name: 'Open the page of Harbor Teal',
    }),
  ).toHaveAttribute('aria-pressed', 'true')
  // The look keeps the name its tile shows, not its entry document's.
  await openPage(page, 'Harbor Teal')
  await expect(sheet(page).getByRole('heading', { level: 2 })).toHaveText(
    'Harbor Teal',
  )
  await expect(standing(page)).toHaveText('Not kept')
  expect(await storedLookContracts(page)).toEqual([])
})

test('puts the Look tool out of reach while an export holds the preview', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'One browser covers the hold')
  await phoneWithRaw(page, testInfo)
  await importLook(
    page,
    'warm.cube',
    [...DISPLAY, createCube('Warm')].join('\n'),
  )
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)

  await exportFullResolution(page)
  // The delivered result holds the deck; the Looks sheet cannot open.
  await expect(exportAction(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(deck(page).locator('[data-mobile-export-panel]')).toBeVisible()
  await expect(lookStrip(page)).toHaveCount(0)
  await expect(sheet(page)).toHaveCount(0)
})
