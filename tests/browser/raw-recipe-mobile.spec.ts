import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'
import { expect, test } from '@playwright/test'

import { gateRawFixture, RAW_FIXTURE } from './support/fixtures'
import { loadRaw, openLab } from './support/lab'
import { exportedLookSha, storedLooks } from './support/recipe'

// Author a recipe on the phone: start one from the Look strip, pick a color
// on the photo with a tap, move what it becomes, keep it, and read its
// exported source as `lmfg look ingest` does, to the same look.

const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/** A touch phone on either browser, as the WebKit project's iPhone is. */
async function openPhone(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  })
  contexts.push(context)
  const page = await context.newPage()
  await openLab(page, testInfo, { surface: 'mobile' })
  return page
}

/** Tap the middle of the photo the stage draws. */
async function tapPhoto(page: Page) {
  const surface = page.locator('[data-raw-pick-surface]:visible').first()
  const box = (await surface.boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
}

test('authors a recipe on the phone: a tapped color moved, kept, read back by lmfg, and edited again from its page', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(300_000)
  const rawPath = gateRawFixture(testInfo, RAW_FIXTURE)
  const page = await openPhone(browser, testInfo)
  await loadRaw(page, rawPath)

  await page
    .getByRole('group', { name: 'Looks' })
    .getByRole('button', { name: 'New recipe' })
    .click()
  const recipe = page.locator('[data-mobile-look-recipe]')
  await expect(recipe).toBeVisible({ timeout: 30_000 })
  const name = recipe.locator('[data-raw-look-recipe-name]')
  await expect(name).toHaveValue('New recipe')

  // A pick owns the photo: the lens leaves it, and a tap adds the color
  // under it without comparing.
  const lens = page.locator('[data-mobile-compare-lens]')
  await expect(lens).toHaveAttribute('aria-pressed', 'false')
  await recipe.getByRole('button', { name: 'Pick from photo' }).click()
  await expect(page.locator('[data-raw-recipe-pick]')).toContainText(
    'Tap the photo to add its color.',
  )
  await expect(lens).toHaveCount(0)
  await tapPhoto(page)
  await expect(page.locator('[data-raw-recipe-pick]')).toHaveCount(0)
  await expect(recipe.locator('[data-raw-look-recipe-point]')).toHaveCount(1)
  await expect(lens).toHaveAttribute('aria-pressed', 'false')
  const lightness = recipe.getByRole('slider', { name: 'Lightness' })
  await lightness.focus()
  for (let step = 0; step < 16; step++) await lightness.press('ArrowRight')
  await name.fill('Phone recipe')

  // Back on the strip, Keep in the footer stores the recipe as it stands.
  await recipe.getByRole('button', { name: 'Back to looks' }).click()
  await page.locator('[data-mobile-look-keep]').click()
  await expect.poll(() => storedLooks(page)).toHaveLength(1)
  await expect(page.locator('[data-mobile-look-keep]')).toHaveCount(0)
  const [kept] = await storedLooks(page)

  // Its page exports the source and contract, which Node reads to the same
  // look.
  await page.getByRole('button', { name: 'Edit recipe' }).waitFor()
  await page.locator('[data-mobile-look-tile][aria-pressed="true"]').click()
  const lookPage = page.locator('[data-mobile-look-page]')
  await expect(lookPage).toBeVisible()
  const exported = await exportedLookSha(page, lookPage)
  expect(exported.lookSha256).toBe(kept)
  expect(exported.document.title).toBe('Phone recipe')
  expect(exported.document.control_points).toHaveLength(1)
  const [point] = exported.document.control_points
  for (const [channel, value] of point.target.entries())
    expect(value).toBeGreaterThanOrEqual(point.source[channel])
  expect(point.target).not.toEqual(point.source)

  // Edit recipe on its page closes the sheet and opens the recipe in the
  // deck, with the photo in view.
  await lookPage.locator('[data-raw-look-action="edit-recipe"]').click()
  await expect(lookPage).toHaveCount(0)
  await expect(recipe).toBeVisible()
  await expect(name).toHaveValue('Phone recipe')
  await expect(recipe.locator('[data-raw-look-recipe-point]')).toHaveCount(1)
})
