import { expect, test } from '@playwright/test'

import { gateRawFixture, RAW_FIXTURE } from './support/fixtures'
import { loadRaw, openLab } from './support/lab'
import { clickPhoto, exportedLookSha, storedLooks } from './support/recipe'

// Author a recipe on the phone: start one from the Look strip, pick a color
// on the photo with a tap, move what it becomes, keep it, and read its
// exported source as `lmfg look ingest` does, to the same look.

test('authors a recipe on the phone: a tapped color moved, kept, read back by lmfg, and edited again from its page', async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(300_000)
  const rawPath = gateRawFixture(testInfo, RAW_FIXTURE)
  await openLab(page, testInfo, { surface: 'mobile' })
  await loadRaw(page, rawPath)

  await page
    .getByRole('group', { name: 'Looks' })
    .getByRole('button', { name: 'New recipe' })
    .click()
  const recipe = page.locator('[data-mobile-look-recipe]')
  await expect(recipe).toBeVisible({ timeout: 30_000 })
  const name = recipe.locator('[data-raw-look-recipe-name]')
  await expect(name).toHaveValue('New recipe')

  await recipe.getByRole('button', { name: 'Pick from photo' }).click()
  await expect(page.locator('[data-raw-recipe-pick]')).toContainText(
    'Tap the photo to add its color.',
  )
  await clickPhoto(page)
  await expect(page.locator('[data-raw-recipe-pick]')).toHaveCount(0)
  await expect(recipe.locator('[data-raw-look-recipe-point]')).toHaveCount(1)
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
