import { Buffer } from 'node:buffer'
import { writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'
import { expect, test } from '@playwright/test'

import { createCube, LOOK_FILE_INPUT } from './support/files'
import { gateRawFixture, RAW_FIXTURE } from './support/fixtures'
import {
  isChromium,
  isMobile,
  loadRaw,
  openLab,
  prepareLab,
  waitForLoaded,
} from './support/lab'

const REFERENCE_ASSET = /\/reference-frame-[\w-]+\.bin$/

// The desktop contexts a test opened, closed after it whatever its outcome.
const desktopContexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(desktopContexts.splice(0).map((context) => context.close()))
})

/**
 * A desktop page on either browser. The WebKit project emulates an iPhone,
 * so the desktop surface gets a context of its own there.
 */
async function openDesktop(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  })
  desktopContexts.push(context)
  const page = await context.newPage()
  await prepareLab(page)
  return page
}

function track(page: Page) {
  return page.locator(
    '[data-raw-compare-track="image"][data-raw-reference-render]',
  )
}

/** The mean colour of a reference canvas, read back from its pixels. */
async function meanColor(page: Page, name: string) {
  return page
    .getByRole('img', { name, exact: true })
    .evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let red = 0
      let green = 0
      let blue = 0
      for (let index = 0; index < data.length; index += 4) {
        red += data[index]
        green += data[index + 1]
        blue += data[index + 2]
      }
      const pixels = data.length / 4
      return {
        red: red / pixels,
        green: green / pixels,
        blue: blue / pixels,
        width: canvas.width,
        height: canvas.height,
      }
    })
}

/** A display look that warms and lifts the picture. */
async function amberCube(testInfo: TestInfo) {
  const path = testInfo.outputPath('amber-fade.cube')
  await writeFile(
    path,
    [
      '# LUMAFORGE_ROLE=display-look',
      '# LUMAFORGE_INPUT_PROFILE=display-srgb',
      createCube('Amber Fade', (value) => 0.08 + value * 0.88),
    ]
      .join('\n')
      .replace(
        /^([\d.]+) ([\d.]+) ([\d.]+)$/gm,
        (_, red, green, blue) =>
          `${Math.min(1, Number(red) * 1.08).toFixed(6)} ${green} ${(Number(blue) * 0.82).toFixed(6)}`,
      ),
    'utf8',
  )
  return path
}

test('draws the reference scene before a RAW opens, with its provenance and no RAW split', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  await page.goto('/raw')

  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
  const frame = await meanColor(page, 'Reference scene')
  expect(frame.width * frame.height).toBeLessThanOrEqual(600_000)
  expect(frame.width / frame.height).toBeCloseTo(4 / 3, 1)
  expect(frame.red + frame.green + frame.blue).toBeGreaterThan(30)
  await expect(page.locator('[data-raw-reference-caption]')).toHaveText(
    'Reference scene · Google Pixel 8 Pro · CC0 · raw.pixls.us',
  )
  await expect(page.getByRole('slider', { name: /^Compare/ })).toHaveCount(0)
})

test('splits the scene without the look against the look, and follows its strength', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  await page.goto('/raw')
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )

  await page
    .locator(LOOK_FILE_INPUT)
    .first()
    .setInputFiles(await amberCube(testInfo))

  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'compare',
  )
  await expect(
    page.getByRole('slider', {
      name: 'Compare the reference scene without and with Amber Fade',
    }),
  ).toBeVisible()
  await expect(
    page.getByText('Without the look', { exact: true }),
  ).toBeVisible()
  const without = await meanColor(page, 'Reference scene')
  const standard = await meanColor(page, 'Reference scene with Amber Fade')
  // Warmer and lifted at Standard strength.
  expect(standard.red - standard.blue).toBeGreaterThan(
    without.red - without.blue + 2,
  )
  expect(standard.green).toBeGreaterThan(without.green)

  const strength = page
    .locator('[data-tool-card="look"]')
    .getByRole('slider', { name: 'Strength' })
  await strength.focus()
  await strength.press('End')
  await expect
    .poll(
      async () =>
        (await meanColor(page, 'Reference scene with Amber Fade')).red,
    )
    .toBeGreaterThan(standard.red + 1)
})

test('leaves the stage to the RAW once one opens or replaces another, and draws the scene again after a reset', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'One browser covers the stage handover')
  const raw = gateRawFixture(testInfo, RAW_FIXTURE)
  await openLab(page, testInfo, { surface: 'desktop' })
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
  const requested: string[] = []
  page.on('request', (request) => {
    if (REFERENCE_ASSET.test(new URL(request.url()).pathname))
      requested.push(request.url())
  })

  await loadRaw(page, raw)
  await expect(track(page)).toHaveCount(0)

  // A replacement has a source from the pick on, so the reference scene
  // never comes back between the two photos.
  const choosing = page.waitForEvent('filechooser')
  await page.locator('[data-raw-header-action="replace"]').click()
  await (await choosing).setFiles(raw)
  await waitForLoaded(page, basename(raw))
  expect(requested).toEqual([])
  await expect(track(page)).toHaveCount(0)

  await page.locator('[data-raw-header-action="reset"]').click()
  await page
    .getByRole('alertdialog', { name: 'Reset session' })
    .getByRole('button', { name: 'Reset session', exact: true })
    .click()
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
})

test('draws the reference scene again after a RAW that fails before any preview', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  await page.goto('/raw')
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )

  // A TIFF header and nothing a RAW reader can use.
  const broken = new Uint8Array(4096)
  broken.set([0x49, 0x49, 0x2A, 0x00])
  await page
    .locator('input[type="file"][accept*=".dng"]')
    .first()
    .setInputFiles({
      name: 'broken.dng',
      mimeType: 'image/x-adobe-dng',
      buffer: Buffer.from(broken),
    })
  // The error card's Dismiss; the CPU preview notice has one of its own.
  const error = page.getByRole('heading', { name: 'Error', level: 3 })
  await expect(error).toBeVisible({ timeout: 120_000 })
  await page
    .locator('div')
    .filter({ has: error })
    .filter({ has: page.getByRole('button', { name: 'Dismiss', exact: true }) })
    .last()
    .getByRole('button', { name: 'Dismiss', exact: true })
    .click()
  await expect(error).toHaveCount(0)
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
})

test('requests no reference scene on the mobile surface', async ({
  page,
}, testInfo) => {
  const requested: string[] = []
  page.on('request', (request) => {
    if (REFERENCE_ASSET.test(new URL(request.url()).pathname))
      requested.push(request.url())
  })
  await openLab(page, testInfo, { surface: 'mobile' })
  expect(isMobile(page)).toBe(true)
  await expect(
    page.getByRole('button', { name: 'Browse RAW files' }),
  ).toBeVisible()
  await page.waitForLoadState('networkidle')

  expect(requested).toEqual([])
  await expect(track(page)).toHaveCount(0)
})

test('says the reference scene could not load when its file does not arrive', async ({
  browser,
}, testInfo) => {
  const page = await openDesktop(browser, testInfo)
  await page.route(REFERENCE_ASSET, (route) => route.fulfill({ status: 404 }))
  await page.goto('/raw')

  await expect(
    page.getByText('The reference scene could not load.'),
  ).toBeVisible()
  await expect(track(page)).toHaveCount(0)
})
