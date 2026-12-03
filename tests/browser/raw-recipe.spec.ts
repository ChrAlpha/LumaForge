import type { Browser, BrowserContext, TestInfo } from '@playwright/test'
import { expect, test } from '@playwright/test'

import { gateRawFixture, RAW_FIXTURE } from './support/fixtures'
import { loadRaw, prepareLab } from './support/lab'
import { clickPhoto, exportedLookSha, storedLooks } from './support/recipe'

// Author a recipe on the desktop: pick a color on the photo, move what it
// becomes, keep the recipe, and read its exported source as `lmfg look
// ingest` does, to the same look.

const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/** A desktop page on either browser; the WebKit project emulates an iPhone. */
async function openDesktop(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    acceptDownloads: true,
  })
  contexts.push(context)
  const page = await context.newPage()
  await prepareLab(page)
  await page.goto('/raw')
  return page
}

test('authors a recipe on a photo: a picked color moved, kept, and read back by lmfg as the same look', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(300_000)
  const rawPath = gateRawFixture(testInfo, RAW_FIXTURE)
  const page = await openDesktop(browser, testInfo)
  await loadRaw(page, rawPath)

  await page.locator('[data-raw-look-new-recipe]').click()
  const card = page.locator('[data-tool-card="look"]')
  const recipe = card.locator('[data-raw-look-recipe]')
  await expect(recipe).toBeVisible({ timeout: 30_000 })
  const name = recipe.locator('[data-raw-look-recipe-name]')
  await expect(name).toHaveValue('New recipe')
  // A new recipe shows its targets as set: at full strength.
  await expect(card.getByRole('slider', { name: 'Strength' })).toHaveAttribute(
    'aria-valuenow',
    '100',
  )

  // A pick waits for a click on the photo, and Escape lets it go.
  await recipe.locator('[data-raw-look-recipe-action="pick"]').click()
  await expect(page.locator('[data-raw-recipe-pick]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-raw-recipe-pick]')).toHaveCount(0)

  await recipe.locator('[data-raw-look-recipe-action="pick"]').click()
  await clickPhoto(page)
  await expect(page.locator('[data-raw-recipe-pick]')).toHaveCount(0)
  await expect(recipe.locator('[data-raw-look-recipe-point]')).toHaveCount(1)
  // The picked point is selected; brighten what it becomes.
  const lightness = recipe.getByRole('slider', { name: 'Lightness' })
  await lightness.focus()
  for (let step = 0; step < 16; step++) await lightness.press('ArrowRight')
  // Keep straight from the name field: it waits for the edits to land, the
  // name the last, and stores the recipe the page shows.
  await name.fill('Brighter point')
  await card.locator('[data-raw-look-action="keep"]').click()
  await expect(card.locator('[data-raw-look-standing]')).toHaveAttribute(
    'data-raw-look-standing',
    'kept',
  )
  await expect(card.locator('[data-raw-look-page] strong')).toHaveText(
    'Brighter point',
  )
  const [kept] = await storedLooks(page)
  const exported = await exportedLookSha(page, card)
  expect(exported.lookSha256).toBe(kept)
  expect(exported.document.title).toBe('Brighter point')
  expect(exported.document.control_points).toHaveLength(1)
  const [point] = exported.document.control_points
  // Brighter: every channel of the target is at or above the source.
  for (const [channel, value] of point.target.entries())
    expect(value).toBeGreaterThanOrEqual(point.source[channel])
  expect(point.target).not.toEqual(point.source)

  // Cleared and opened again from the library, the recipe reads back from
  // its stored source.
  await card.locator('[data-raw-look-action="clear"]').click()
  await expect(recipe).toHaveCount(0)
  await page
    .locator('[data-raw-look-library]')
    .getByRole('button', { name: 'Brighter point' })
    .click()
  await expect(name).toHaveValue('Brighter point')
  await expect(recipe.locator('[data-raw-look-recipe-point]')).toHaveCount(1)

  // A rename keeps the look and changes its source: it stands changed,
  // and Keep stores the new name in its place.
  await name.fill('Renamed point')
  await expect(card.locator('[data-raw-look-page] strong')).toHaveText(
    'Renamed point',
  )
  await expect(card.locator('[data-raw-look-standing]')).toHaveAttribute(
    'data-raw-look-standing',
    'changed',
  )
  await card.locator('[data-raw-look-action="keep"]').click()
  await expect(card.locator('[data-raw-look-standing]')).toHaveAttribute(
    'data-raw-look-standing',
    'kept',
  )
  expect(await storedLooks(page)).toEqual([kept])
  const renamed = await exportedLookSha(page, card)
  expect(renamed.lookSha256).toBe(kept)
  expect(renamed.document.title).toBe('Renamed point')

  // An edit of the kept recipe stands changed, and Keep replaces it.
  const hue = recipe.getByRole('slider', { name: 'Hue' })
  await recipe
    .locator('[data-raw-look-recipe-point="0"] button')
    .first()
    .click()
  await hue.focus()
  for (let step = 0; step < 20; step++) await hue.press('ArrowRight')
  await expect(card.locator('[data-raw-look-standing]')).toHaveAttribute(
    'data-raw-look-standing',
    'changed',
  )
  await card.locator('[data-raw-look-action="keep"]').click()
  await expect(card.locator('[data-raw-look-standing]')).toHaveAttribute(
    'data-raw-look-standing',
    'kept',
  )
  await expect.poll(() => storedLooks(page)).toHaveLength(1)
  expect((await storedLooks(page))[0]).not.toBe(kept)
})
