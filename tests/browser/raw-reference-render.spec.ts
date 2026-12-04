import { Buffer } from 'node:buffer'
import { writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  TestInfo,
} from '@playwright/test'
import { expect, test } from '@playwright/test'

import {
  AUDIT_CATALOG_URL,
  AUDIT_LOOK_TITLE,
  serveAuditCatalog,
} from './support/catalog'
import {
  createCube,
  LOOK_FILE_INPUT,
  storedLookContracts,
} from './support/files'
import { gateRawFixture, PUBLIC_DNG, RAW_FIXTURE } from './support/fixtures'
import {
  deck,
  isChromium,
  isMobile,
  keepFromFooter,
  lens,
  loadRaw,
  lookStrip,
  moveAwayFromToasts,
  openLab,
  openRawAction,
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

/**
 * Nothing covers the middle of `locator`. Hit testing skips an element that
 * takes no pointer events (the caption is one), so it takes them while the
 * point is tested.
 */
async function uncovered(locator: Locator) {
  return locator.evaluate((element: HTMLElement) => {
    const before = element.style.pointerEvents
    element.style.pointerEvents = 'auto'
    const box = element.getBoundingClientRect()
    const top = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    )
    element.style.pointerEvents = before
    return top !== null && element.contains(top)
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

test('opens the phone on the reference scene: a look tried, kept, split and peeked, the Looks sheet, then the photo and the scene again after a reset', async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(300_000)
  const raw = gateRawFixture(testInfo, PUBLIC_DNG)
  await serveAuditCatalog(page)
  await openLab(page, testInfo, {
    surface: 'mobile',
    path: `/raw?luts=${encodeURIComponent(AUDIT_CATALOG_URL)}`,
  })
  expect(isMobile(page)).toBe(true)

  // The scene draws as a photo would, under the topbar, with Look's deck and
  // no tool tabs; the topbar opens a RAW.
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
  const frame = await meanColor(page, 'Reference scene')
  expect(frame.width / frame.height).toBeCloseTo(4 / 3, 1)
  // Its caption stays clear, the CPU preview's notice included (WebKit).
  const caption = page.locator('[data-raw-reference-caption]')
  await expect(caption).toBeVisible()
  expect(await uncovered(caption)).toBe(true)
  await expect(page.getByRole('tablist', { name: 'Lab modes' })).toHaveCount(0)
  await expect(openRawAction(page)).toBeVisible()
  await expect(page.locator('[data-raw-upload-dock]')).toHaveCount(0)
  // The engine's state reads in words, whole, on the topbar's meta line.
  const readiness = page.locator('[data-mobile-readiness]')
  await expect(readiness).toHaveText(/^Engine /)
  expect(
    await readiness.evaluate((span) => {
      const line = span.parentElement!
      return (
        span.getBoundingClientRect().right <=
        line.getBoundingClientRect().left + line.clientWidth + 0.5
      )
    }),
  ).toBe(true)
  const trackBox = (await track(page).boundingBox())!
  const deckBox = (await deck(page).boundingBox())!
  expect(trackBox.y + trackBox.height).toBeLessThanOrEqual(deckBox.y + 1)

  // Nothing to compare without a look, and a tap says what to do.
  await expect(lens(page)).toBeDisabled()
  await expect(lens(page)).toHaveAccessibleDescription(
    'Choose a look to compare it on the scene',
  )

  // A catalog look tried from the strip draws on the scene, and is kept.
  await lookStrip(page)
    .getByRole('button', { name: AUDIT_LOOK_TITLE })
    .click({ timeout: 60_000 })
  await expect(track(page)).toHaveAttribute('data-raw-reference-render', 'look')
  const withLook = await meanColor(
    page,
    `Reference scene with ${AUDIT_LOOK_TITLE}`,
  )
  expect(
    Math.abs(withLook.red - frame.red) +
      Math.abs(withLook.green - frame.green) +
      Math.abs(withLook.blue - frame.blue),
  ).toBeGreaterThan(3)
  expect(await storedLookContracts(page)).toEqual([])
  await keepFromFooter(page)
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)

  // The lens splits the scene, and a hold shows it without the look.
  await expect(lens(page)).toBeEnabled()
  await expect(lens(page)).toHaveAccessibleDescription(
    'Tap to split · hold to see it without the look',
  )
  await lens(page).click()
  await expect(lens(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'compare',
  )
  await expect(
    page.getByRole('slider', {
      name: `Compare the reference scene without and with ${AUDIT_LOOK_TITLE}`,
    }),
  ).toBeVisible()
  await lens(page).click()
  await expect(track(page)).toHaveAttribute('data-raw-reference-render', 'look')
  await lens(page).hover()
  await page.mouse.down()
  // Past the 250ms long press.
  await page.waitForTimeout(450)
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'frame',
  )
  await page.mouse.up()
  await expect(track(page)).toHaveAttribute('data-raw-reference-render', 'look')
  // A split left open on the scene closes with the photo's handoff below,
  // and the reset brings the scene back without it, on either executor. The
  // pointer the hold left on the lens holds the toasts open over it.
  await moveAwayFromToasts(page)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 15_000,
  })
  await lens(page).click()
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'compare',
  )

  // The Looks sheet lists the kept look before any photo.
  await page.getByRole('button', { name: 'Looks', exact: true }).click()
  const sheet = page.locator('[data-mobile-looks-view]')
  await expect(sheet).toHaveAttribute('data-mobile-looks-view', 'overview')
  await expect(
    sheet
      .getByRole('region', { name: 'Your looks' })
      .getByRole('button', { name: new RegExp(`^${AUDIT_LOOK_TITLE}`) }),
  ).toContainText('Kept')
  await moveAwayFromToasts(page)
  await page.getByRole('button', { name: 'Close your looks' }).click()
  await expect(sheet).toHaveCount(0)

  // Open RAW: the photo replaces the scene, and the tools arrive.
  await loadRaw(page, raw)
  await expect(track(page)).toHaveCount(0)
  await expect(page.getByRole('tablist', { name: 'Lab modes' })).toBeVisible()
  await expect(openRawAction(page)).toHaveCount(0)

  // Reset brings the scene back, with the look still on it.
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Reset session' }).click()
  await page
    .getByRole('alertdialog', { name: 'Reset session' })
    .getByRole('button', { name: 'Reset session', exact: true })
    .click()
  await expect(track(page)).toHaveAttribute(
    'data-raw-reference-render',
    'look',
    {
      timeout: 30_000,
    },
  )
  await expect(lens(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(openRawAction(page)).toBeVisible()
})

for (const surface of ['desktop', 'mobile'] as const) {
  test(`says on the ${surface} stage that the reference scene could not load, while looks still change and keep`, async ({
    browser,
    page,
  }, testInfo) => {
    const lab =
      surface === 'desktop' ? await openDesktop(browser, testInfo) : page
    await lab.route(REFERENCE_ASSET, (route) => route.fulfill({ status: 500 }))
    if (surface === 'desktop') await lab.goto('/raw')
    else await openLab(lab, testInfo, { surface: 'mobile' })

    const unavailable = lab.getByText('The reference scene could not load.')
    await expect(unavailable).toBeVisible()
    expect(await uncovered(unavailable)).toBe(true)
    // The line spans the stage, so it never wraps at half its width.
    const widths = await unavailable.evaluate((line) => ({
      line: line.getBoundingClientRect().width,
      stage: (line as HTMLElement).offsetParent!.getBoundingClientRect().width,
    }))
    expect(widths.line).toBeGreaterThan(widths.stage * 0.9)
    await expect(track(lab)).toHaveCount(0)

    // A look file still lands and is kept; with nothing to draw it on, the
    // look pages point to the RAW it will apply to.
    const cube = await amberCube(testInfo)
    if (surface === 'desktop') {
      await expect(
        lab.getByText(/Add a look file or choose one from a catalog/),
      ).toBeVisible()
      await lab.locator(LOOK_FILE_INPUT).first().setInputFiles(cube)
    } else {
      await expect(
        lab.getByText('No look · choose one for the RAW you open'),
      ).toBeVisible()
      await lab.locator('[data-mobile-look-import-input]').setInputFiles(cube)
    }
    await expect.poll(() => storedLookContracts(lab)).toHaveLength(1)
    await expect(track(lab)).toHaveCount(0)
  })
}
