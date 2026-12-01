import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'

import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'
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
import {
  createCube,
  LOOK_FILE_INPUT,
  sha256,
  storedLookContracts,
} from './support/files'
import { gateRawFixture, PUBLIC_DNG } from './support/fixtures'
import {
  exportFullResolution,
  isChromium,
  loadRaw,
  openLab,
  prepareLab,
} from './support/lab'

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]

const library = (page: Page) => page.locator('[data-raw-look-library-column]')
const lookPage = (page: Page) => page.locator('[data-tool-card="look"]')
const standing = (page: Page) =>
  lookPage(page).locator('[data-raw-look-standing]')
const action = (page: Page, name: string) =>
  lookPage(page).locator(`[data-raw-look-action="${name}"]`)

async function addLook(page: Page, name: string, text: string) {
  await library(page)
    .locator(LOOK_FILE_INPUT)
    .setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(text),
    })
}

async function chooseOutput(page: Page, name: string) {
  await lookPage(page)
    .getByRole('button', { name: 'Change LUT contract' })
    .click()
  const picker = page.getByRole('dialog', { name: 'LUT contract browser' })
  await picker.getByRole('tab', { name: 'Output', exact: true }).click()
  await picker
    .getByRole('searchbox')
    .fill(name.replace(/^Use | as LUT output$/g, ''))
  await picker.getByRole('button', { name }).click()
  await expect(picker).toHaveCount(0)
}

// The desktop contexts a test opened, closed after it whatever its outcome.
const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/**
 * A desktop page wide enough for the library column, on either browser: the
 * WebKit project emulates an iPhone, so both get a context of their own.
 */
async function openDesktop(
  browser: Browser,
  testInfo: TestInfo,
  path = '/raw',
  prepare?: (page: Page) => Promise<void>,
) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  })
  contexts.push(context)
  const page = await context.newPage()
  await prepareLab(page)
  await prepare?.(page)
  await page.goto(path)
  await expect(library(page)).toBeVisible()
  return page
}

/** The contract sources of the looks the library keeps. */
async function storedContractSources(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('lumaforge-looks')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const records = await new Promise<
      Array<{ record: { provenance: { contract_source: string } } }>
    >((resolve, reject) => {
      const request = db.transaction('looks').objectStore('looks').getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return records.map((value) => value.record.provenance.contract_source)
  })
}

/** Try the contract the file name suggests. */
async function applySuggestedContract(page: Page) {
  const apply = lookPage(page).getByRole('button', {
    name: 'Use this contract',
  })
  await apply.click()
  await expect(apply).toBeHidden()
}

test('keeps a look as it is added, tries contracts until Keep, reopens and removes it', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  await expect(library(page)).toContainText('Looks you add are kept here')

  // A declared contract is kept as the file is added.
  await addLook(page, 'warm.cube', [...DISPLAY, createCube('Warm')].join('\n'))
  await expect(standing(page)).toHaveText('Kept')
  await expect(
    library(page).getByRole('button', { name: 'Warm' }),
  ).toHaveAttribute('aria-current', 'true')
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)

  // Another contract is a trial on the kept look: drawn, not stored.
  await chooseOutput(page, 'Use Display P3 / sRGB as LUT output')
  await expect(standing(page)).toHaveText('Contract changed')
  expect(await storedLookContracts(page)).toHaveLength(1)
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  // Keeping it replaced the look it was opened as.
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([
      expect.objectContaining({
        output: expect.objectContaining({ gamut: 'display-p3' }),
      }),
    ])

  // A file waiting for a contract is a candidate the library does not hold.
  await addLook(page, 'Panasonic VLog to Rec709.cube', createCube('Plain'))
  await expect(
    library(page).locator('[data-raw-look-candidate]'),
  ).toContainText('Plain')
  await expect(standing(page)).toHaveText('Not kept')
  await applySuggestedContract(page)
  await expect(action(page, 'keep')).toBeVisible()
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  await expect.poll(() => storedLookContracts(page)).toHaveLength(2)

  // Choosing a look in the library makes it the active look again.
  await library(page).getByRole('button', { name: 'Warm' }).click()
  await expect(lookPage(page)).toContainText('Warm')
  await expect(standing(page)).toHaveText('Kept')

  // Removed, it stays on the page as a candidate.
  await action(page, 'remove').click()
  await expect(standing(page)).toHaveText('Not kept')
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)
  await expect(library(page).getByRole('button', { name: 'Warm' })).toHaveCount(
    0,
  )
})

test("keeps a catalog entry it tried under its catalog's contract, or under one the user chose", async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(
    browser,
    testInfo,
    `/raw?luts=${encodeURIComponent(AUDIT_CATALOG_URL)}`,
    serveAuditCatalog,
  )
  const loadEntry = async () => {
    await library(page)
      .getByRole('button', { name: 'Open Catalog from example.com' })
      .click()
    await page
      .getByRole('dialog', { name: 'Catalog from example.com LUTs' })
      .getByRole('button', { name: 'Load Audit Rec.709 Print' })
      .click()
    await expect(lookPage(page)).toContainText('Audit Rec.709 Print')
  }
  await loadEntry()
  // Named by its entry, tried and not stored.
  await expect(standing(page)).toHaveText('Not kept')
  expect(await storedLookContracts(page)).toEqual([])
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  await expect.poll(() => storedContractSources(page)).toEqual(['catalog'])

  // Under another contract the user tried, the kept look is the user's.
  await chooseOutput(page, 'Use Display sRGB as LUT output')
  await expect(standing(page)).toHaveText('Contract changed')
  await action(page, 'keep').click()
  await expect(standing(page)).toHaveText('Kept')
  await expect.poll(() => storedContractSources(page)).toEqual(['user'])
})

test('exports a kept look as its source and a contract file that ingest reads back to the same look', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  const text = createCube('Export Me')
  // No spaces: WebKit saves a download with them replaced.
  await addLook(page, 'VLog_to_Rec709.cube', text)
  await applySuggestedContract(page)
  // A candidate is exported once kept.
  await expect(action(page, 'export')).toBeDisabled()
  await action(page, 'keep').click()
  const lookSha256 = await lookPage(page)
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
  const source = downloads.find((file) => file.name === 'VLog_to_Rec709.cube')!
  const contract = downloads.find(
    (file) => file.name === 'VLog_to_Rec709.cube.contract.json',
  )!
  const bytes = new Uint8Array(await readFile(source.path))
  expect(Buffer.from(bytes).toString('utf8')).toBe(text)

  // The rules `lmfg look ingest <source> --contract <file>` reads them by.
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

test('relists a look another tab keeps', async ({ browser }, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  const other = await page.context().newPage()
  await prepareLab(other)
  await other.goto('/raw')
  await expect(library(other)).toContainText('Looks you add are kept here')

  await addLook(
    page,
    'shared.cube',
    [...DISPLAY, createCube('Shared')].join('\n'),
  )
  await expect(standing(page)).toHaveText('Kept')

  await expect(
    library(other).getByRole('button', { name: 'Shared' }),
  ).toBeVisible()
})

test('holds every look control while an export holds the preview, and says why', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'One browser covers the hold')
  testInfo.setTimeout(300_000)
  const raw = gateRawFixture(testInfo, PUBLIC_DNG)
  await openLab(page, testInfo, { surface: 'desktop' })
  await loadRaw(page, raw)
  await addLook(page, 'warm.cube', [...DISPLAY, createCube('Warm')].join('\n'))
  await expect(standing(page)).toHaveText('Kept')

  await exportFullResolution(page)
  // The finished export holds the preview released until Restore.
  await expect(
    lookPage(page).getByText(
      'Looks cannot change while an export runs or holds the preview.',
    ),
  ).toBeVisible()
  for (const name of ['export', 'remove', 'clear'])
    await expect(action(page, name)).toBeDisabled()
  await expect(
    lookPage(page).getByRole('button', { name: 'Change LUT contract' }),
  ).toBeDisabled()
  await expect(
    library(page).getByRole('button', { name: 'Warm' }),
  ).toBeDisabled()
  await expect(
    library(page)
      .getByRole('button', { name: /Load LUTs from/ })
      .first(),
  ).toBeDisabled()
})
