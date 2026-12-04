import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

const ENGLISH_LOCALE = 'en'
const LOCALE_STORAGE_KEY = 'lumaforge.locale'
const COMPARE_REST = 50
const COMPARE_SWEEP_FROM = 86

async function openEnglishLanding(
  page: Page,
  options: { waitUntil?: 'load' | 'domcontentloaded' } = {},
) {
  await page.addInitScript(
    ({ key, locale }) => {
      try {
        if (window.localStorage.getItem(key) === null) {
          window.localStorage.setItem(key, locale)
        }
      } catch {}
    },
    { key: LOCALE_STORAGE_KEY, locale: ENGLISH_LOCALE },
  )

  await page.goto('/', { waitUntil: options.waitUntil ?? 'load' })
  await expect(page.getByRole('main')).toBeVisible()
}

function captureBrowserErrors(page: Page) {
  const errors: string[] = []

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => {
    errors.push(`page: ${error.message}`)
  })

  return errors
}

async function readSliderValue(page: Page) {
  const value = await page.getByRole('slider').getAttribute('aria-valuenow')

  return Number(value)
}

/** The load sweep runs once; wait for it so tests start from the rest state. */
async function waitForCompareRest(page: Page) {
  await expect
    .poll(() => readSliderValue(page), { timeout: 8_000 })
    .toBe(COMPARE_REST)
}

test('presents the four verbs without browser errors', async ({
  page,
}, testInfo) => {
  const browserErrors = captureBrowserErrors(page)
  await openEnglishLanding(page)

  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

  const namedSections = main.locator(':scope > section')
  expect(await namedSections.count()).toBe(4)
  expect(
    await namedSections.evaluateAll((sections) =>
      sections.every(
        (section) =>
          section.hasAttribute('aria-label') ||
          section.hasAttribute('aria-labelledby'),
      ),
    ),
  ).toBe(true)

  const verbs = page.getByRole('region', { name: /four verbs, one engine/i })
  await expect(verbs.locator('.lf-verb-list > li')).toHaveCount(4)

  const pipeline = page.getByRole('list', {
    name: /color pipeline from raw development to jpeg/i,
  })
  await expect(pipeline.getByRole('listitem')).toHaveCount(7)

  const landingCopy = await main.textContent()
  for (const feature of [
    /\.ARW, \.NEF, \.CR3/,
    /\d+ more RAW formats/,
    /no account, no install, no upload/i,
    /ingest/i,
    /apply/i,
    /compile/i,
    /verify/i,
    /LUMIX/,
    /Camera Raw/,
    /ΔE00 p50 \d\.\d\d · p95 \d\.\d\d/,
    /full-resolution jpeg/i,
    /local by default/i,
  ]) {
    expect(landingCopy).toMatch(feature)
  }

  const renders = main.locator('.lf-hero-figure img')
  await expect(renders).toHaveCount(2)
  await expect
    .poll(() =>
      renders
        .last()
        .evaluate(
          (image) =>
            image instanceof HTMLImageElement &&
            image.complete &&
            image.naturalWidth > 0,
        ),
    )
    .toBe(true)

  const imageSource = await renders.last().evaluate((image) => {
    if (!(image instanceof HTMLImageElement)) {
      throw new TypeError(`Expected an <img>, found <${image.localName}>`)
    }
    const source = new URL(image.currentSrc)
    return {
      origin: source.origin,
      pageOrigin: window.location.origin,
      pathname: source.pathname,
    }
  })
  expect(imageSource.origin).toBe(imageSource.pageOrigin)
  expect(imageSource.pathname).toMatch(/\/reference-with[^/]*\.jpg$/i)

  const lab = page.getByRole('img', {
    name: /lumaforge raw lab in chromium/i,
  })
  await lab.scrollIntoViewIfNeeded()
  const expectedLab =
    testInfo.project.name === 'webkit-ios-safe'
      ? { height: 900, loaded: true, width: 720 }
      : { height: 900, loaded: true, width: 1440 }
  await expect
    .poll(() =>
      lab.evaluate((image) =>
        image instanceof HTMLImageElement
          ? {
              height: image.naturalHeight,
              loaded: image.complete && image.naturalWidth > 0,
              width: image.naturalWidth,
            }
          : { element: image.localName },
      ),
    )
    .toEqual(expectedLab)
  expect(
    await lab.evaluate(
      (image) =>
        image instanceof HTMLImageElement &&
        new URL(image.currentSrc).pathname.endsWith('.webp'),
    ),
  ).toBe(true)

  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    'content',
    'oklch(0.075 0.006 255)',
  )

  // Every link that stays on the site opens the lab; the recipe downloads.
  const productCtas = page.locator(
    'nav a:not([target="_blank"]):not([href="/"]), main a:not([target="_blank"]):not([download])',
  )
  expect(await productCtas.count()).toBeGreaterThanOrEqual(3)
  for (let index = 0; index < (await productCtas.count()); index += 1) {
    await expect(productCtas.nth(index)).toHaveAttribute('href', '/raw')
  }

  await page.evaluate(() => document.fonts.ready)
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - window.innerWidth,
    body: document.body.scrollWidth - window.innerWidth,
  }))
  expect(overflow.document).toBeLessThanOrEqual(1)
  expect(overflow.body).toBeLessThanOrEqual(1)

  expect(
    browserErrors,
    `unexpected browser errors:\n${browserErrors.join('\n')}`,
  ).toEqual([])
})

test('apply rail marks the look steps and the output', async ({ page }) => {
  await openEnglishLanding(page)

  const rail = page.getByRole('list', {
    name: /color pipeline from raw development to jpeg/i,
  })
  const layout = await rail.evaluate((element) => {
    const items = [...element.children] as HTMLElement[]
    const index = (item: HTMLElement) =>
      getComputedStyle(item.querySelector('span')!).color
    return {
      roles: items.map((item) => item.dataset.contractRole),
      stacked: items.every(
        (item, i) =>
          i === 0 ||
          item.getBoundingClientRect().top >
            items[i - 1].getBoundingClientRect().top,
      ),
      stage: index(items[0]),
      look: index(items[3]),
      output: index(items[6]),
    }
  })

  expect(layout.roles).toEqual([
    'stage',
    'stage',
    'stage',
    'look',
    'look',
    'look',
    'output',
  ])
  expect(layout.stacked).toBe(true)
  expect(new Set([layout.stage, layout.look, layout.output]).size).toBe(3)
})

test('compare reveals the look once after its render loads', async ({
  page,
}) => {
  // Hold the render back so the armed state is observable before the sweep.
  let releaseImage: (() => void) | null = null
  const held = new Promise<void>((resolve) => {
    releaseImage = resolve
  })
  await page.route('**/reference-with-*.jpg', async (route) => {
    await held
    await route.continue()
  })

  // The held image would also hold the window load event, so wait for DOM only.
  await openEnglishLanding(page, { waitUntil: 'domcontentloaded' })

  const slider = page.getByRole('slider')
  await expect(slider).toHaveAttribute(
    'aria-valuenow',
    String(COMPARE_SWEEP_FROM),
  )
  await page.waitForTimeout(400)
  await expect(slider).toHaveAttribute(
    'aria-valuenow',
    String(COMPARE_SWEEP_FROM),
  )

  releaseImage!()
  await waitForCompareRest(page)
  await page.waitForTimeout(300)
  expect(await readSliderValue(page)).toBe(COMPARE_REST)
})

test('primary action distinguishes hover and press feedback', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium-desktop',
    'Pointer feedback is covered in the desktop browser project',
  )
  await openEnglishLanding(page)

  const action = page.locator('.lf-hero .lf-button-primary')
  await action.hover()
  await expect(action).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -1)')

  const bounds = await action.boundingBox()
  expect(bounds).toBeTruthy()
  await page.mouse.down()
  await expect(action).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 1)')
  await page.mouse.move(bounds!.x - 4, bounds!.y - 4)
  await page.mouse.up()
})

test('compare follows a real pointer drag', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium-desktop',
    'Mouse dragging is covered in the desktop browser project',
  )
  await openEnglishLanding(page)
  await waitForCompareRest(page)

  const slider = page.getByRole('slider')
  await slider.scrollIntoViewIfNeeded()
  const box = await slider.boundingBox()
  expect(box).toBeTruthy()
  const before = await readSliderValue(page)

  await page.mouse.move(box!.x + box!.width * 0.22, box!.y + box!.height / 2)
  await page.mouse.down()
  await expect(slider).toHaveAttribute('data-dragging', 'true')
  await page.mouse.move(box!.x + box!.width * 0.78, box!.y + box!.height / 2, {
    steps: 12,
  })
  await page.mouse.up()

  await expect.poll(() => readSliderValue(page)).toBeGreaterThan(before)
  await expect(slider).not.toHaveAttribute('data-dragging', 'true')
})

test('locale choice survives a reload', async ({ page }) => {
  await openEnglishLanding(page)

  const localeToggle = page.getByRole('button', {
    name: 'Switch to Chinese',
  })
  await localeToggle.click()
  await expect(
    page.getByRole('heading', { level: 1, name: /看清风格/ }),
  ).toBeVisible()
  const titlePhrases = page.locator('.lf-hero-title-phrases > span')
  await expect(titlePhrases).toHaveText(['看清风格，', '量准每一份副本。'])
  expect(
    await titlePhrases.evaluateAll((phrases) =>
      phrases.every(
        (phrase) => getComputedStyle(phrase).whiteSpace === 'nowrap',
      ),
    ),
  ).toBe(true)
  await expect(
    page.getByRole('button', { name: 'Switch to English' }),
  ).toBeVisible()
  expect(
    await page.evaluate(
      (key) => window.localStorage.getItem(key),
      LOCALE_STORAGE_KEY,
    ),
  ).toBe('zh-CN')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')

  await page.reload()
  await expect(
    page.getByRole('heading', { level: 1, name: /看清风格/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Switch to English' }),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
})

test('intermediate desktop keeps the verbs inside the editorial gutter', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium-desktop',
    'The intermediate desktop breakpoint is covered in Chromium',
  )
  await page.setViewportSize({ width: 920, height: 900 })
  await openEnglishLanding(page)

  const layout = await page.locator('.lf-verb-list').evaluate((list) => {
    const bounds = list.getBoundingClientRect()

    return {
      documentWidth: document.documentElement.scrollWidth,
      rightGutter: window.innerWidth - bounds.right,
      viewportWidth: window.innerWidth,
    }
  })

  expect(layout.rightGutter).toBeGreaterThanOrEqual(40)
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
})

test('mobile first viewport opens on the photograph', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'webkit-ios-safe',
    'The compact first viewport is covered in mobile WebKit',
  )
  await page.setViewportSize({ width: 393, height: 660 })
  await openEnglishLanding(page)

  const heroFigure = page.locator('.lf-hero-figure')
  const readGeometry = () =>
    page.evaluate(() => {
      const figure = document
        .querySelector('.lf-hero-figure')!
        .getBoundingClientRect()
      const title = document
        .querySelector('.lf-hero h1')!
        .getBoundingClientRect()
      const nav = document.querySelector('nav')!.getBoundingClientRect()
      return {
        figureBelowNav: figure.top >= nav.bottom,
        figureBeforeTitle: figure.bottom <= title.top,
        visibleHeight: Math.max(
          0,
          Math.min(figure.bottom, window.innerHeight) - Math.max(figure.top, 0),
        ),
      }
    })

  await expect(heroFigure).toBeVisible()
  await expect
    .poll(async () => (await readGeometry()).visibleHeight)
    .toBeGreaterThanOrEqual(240)
  const geometry = await readGeometry()
  expect(geometry.figureBelowNav).toBe(true)
  expect(geometry.figureBeforeTitle).toBe(true)

  await page.getByRole('button', { name: 'Switch to Chinese' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: /看清风格/ }),
  ).toBeVisible()
  await expect
    .poll(async () => (await readGeometry()).visibleHeight)
    .toBeGreaterThanOrEqual(240)
})

test('phone keeps every verb inside the viewport in both locales', async ({
  page,
}, testInfo) => {
  // Chromium breaks the Chinese format list less readily than WebKit.
  if (testInfo.project.name === 'chromium-desktop')
    await page.setViewportSize({ width: 393, height: 852 })
  await openEnglishLanding(page)

  // Each verb's copy, rail and artifact stays inside the verb's column.
  const overflow = () =>
    page
      .locator('.lf-verb > *')
      .evaluateAll((parts) =>
        parts
          .filter(
            (part) =>
              part.getBoundingClientRect().right >
              part.parentElement!.getBoundingClientRect().right + 0.5,
          )
          .map((part) => part.className || part.tagName),
      )
  expect(await overflow()).toEqual([])
  await page.getByRole('button', { name: 'Switch to Chinese' }).click()
  await expect(
    page.getByRole('heading', { level: 2, name: '四个动作，同一个引擎。' }),
  ).toBeVisible()
  expect(await overflow()).toEqual([])
})

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })

  test('keeps the complete landing content visible and skips the sweep', async ({
    page,
  }) => {
    await openEnglishLanding(page)

    expect(
      await page.evaluate(
        () => matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    ).toBe(true)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const slider = page.getByRole('slider')
    await expect(slider).toBeVisible()
    await expect(slider).toHaveAttribute('aria-valuenow', String(COMPARE_REST))
    const action = page.locator('.lf-hero .lf-button-primary')
    await action.hover()
    await expect(action).toHaveCSS('transform', 'none')
    await expect(
      page.getByRole('heading', { name: /bring a look.*see what it does/i }),
    ).toBeVisible()
  })
})

test('mobile navigation and controls fit safe touch geometry', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'webkit-ios-safe',
    'Touch geometry targets the configured iPhone WebKit project',
  )
  await page.setViewportSize({ width: 428, height: 800 })
  await openEnglishLanding(page)

  const navCta = page
    .getByRole('navigation')
    .getByRole('link', { name: 'Open RAW lab' })
  await expect(navCta).toBeVisible()
  await expect(navCta.locator('span')).toBeVisible()
  expect(
    await navCta.evaluate(
      (element) =>
        getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
    ),
  ).toBe(true)
  await expect(page.getByRole('slider')).toHaveCSS('touch-action', 'pan-y')

  const measurements = await page.evaluate(() => {
    const targets = Array.from(
      document.querySelectorAll<HTMLElement>(
        'nav a, nav button, main a, footer a, [role="slider"]',
      ),
    ).map((element) => {
      const bounds = element.getBoundingClientRect()
      return {
        name:
          element.getAttribute('aria-label') ||
          element.textContent?.trim() ||
          element.tagName,
        height: bounds.height,
        width: bounds.width,
        left: bounds.left,
        right: bounds.right,
      }
    })
    const navBounds = document.querySelector('nav')!.getBoundingClientRect()

    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      nav: {
        left: navBounds.left,
        right: navBounds.right,
        width: navBounds.width,
      },
      targets,
    }
  })

  expect(measurements.documentWidth).toBeLessThanOrEqual(
    measurements.viewportWidth + 1,
  )
  expect(measurements.bodyWidth).toBeLessThanOrEqual(
    measurements.viewportWidth + 1,
  )
  expect(measurements.nav.left).toBeGreaterThanOrEqual(-0.5)
  expect(measurements.nav.right).toBeLessThanOrEqual(
    measurements.viewportWidth + 0.5,
  )
  expect(measurements.nav.width).toBeLessThanOrEqual(
    measurements.viewportWidth + 1,
  )

  for (const target of measurements.targets) {
    expect
      .soft(target.width, `${target.name} touch width`)
      .toBeGreaterThanOrEqual(44)
    expect
      .soft(target.height, `${target.name} touch height`)
      .toBeGreaterThanOrEqual(44)
    expect
      .soft(target.left, `${target.name} left edge`)
      .toBeGreaterThanOrEqual(-0.5)
    expect
      .soft(target.right, `${target.name} right edge`)
      .toBeLessThanOrEqual(measurements.viewportWidth + 0.5)
  }

  await waitForCompareRest(page)
  const slider = page.getByRole('slider')
  await slider.scrollIntoViewIfNeeded()
  const box = await slider.boundingBox()
  expect(box).toBeTruthy()
  const before = await readSliderValue(page)
  await page.touchscreen.tap(
    box!.x + box!.width * 0.72,
    box!.y + box!.height / 2,
  )
  await expect.poll(() => readSliderValue(page)).toBeGreaterThan(before)
})
