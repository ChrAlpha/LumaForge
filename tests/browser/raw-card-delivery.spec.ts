import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'

import type {
  Browser,
  BrowserContext,
  Download,
  Locator,
  Page,
  TestInfo,
} from '@playwright/test'
import { expect, test } from '@playwright/test'

import { createCube, sha256, storedCompiles } from './support/files'
import { prepareLab } from './support/lab'

// Card delivery: a compiled LUMIX file is offered under the card name the
// library claims for it, as `lmfg` claims one, downloads under that name on
// every browser, and, where the browser can write to a folder, goes to a
// card's root without replacing any file there and is read back.

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
/** An identity display look: an approximate LUMIX bake. */
const identity = [...DISPLAY, createCube('Plain Display')].join('\n')
/** Another look under the same title. */
const lifted = [
  ...DISPLAY,
  createCube('Plain Display', (value) => 0.04 + value * 0.92),
].join('\n')

const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/**
 * A desktop page. On Chromium the folder picker hands back an OPFS folder,
 * `card`, standing in for a card's root.
 */
async function openDesktop(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    acceptDownloads: true,
  })
  contexts.push(context)
  const page = await context.newPage()
  await prepareLab(page)
  if (testInfo.project.name.includes('chromium'))
    await page.addInitScript(() => {
      Object.assign(window, {
        showDirectoryPicker: async () =>
          (await navigator.storage.getDirectory()).getDirectoryHandle('card', {
            create: true,
          }),
      })
    })
  await page.goto('/raw')
  return page
}

const lookCard = (page: Page) => page.locator('[data-tool-card="look"]')
const compileAction = (scope: Locator, name: string) =>
  scope.locator(`[data-raw-look-compile-action="${name}"]`)

/** Keep a cube file as the active look, at full strength. */
async function keep(page: Page, name: string, text: string) {
  await page
    .locator('input[type="file"][accept=".cube,.xmp,.json"]')
    .first()
    .setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(text),
    })
  const scope = lookCard(page)
  await expect(scope.locator('[data-raw-look-fact="source"]')).toContainText(
    name,
    { timeout: 60_000 },
  )
  await expect(scope.locator('[data-raw-look-standing="kept"]')).toBeVisible({
    timeout: 60_000,
  })
  const strength = scope.getByRole('slider', { name: 'Strength' })
  await strength.focus()
  await strength.press('End')
  return scope
}

/** Compile the look on `scope` for a LUMIX card and wait for its verdict. */
async function compileLumix(scope: Locator) {
  await scope.locator('[data-compile-target="panasonic-lumix-cube"]').click()
  await compileAction(scope, 'compile').click()
  await expect(scope.locator('[data-raw-look-compile]')).toHaveAttribute(
    'data-raw-look-compile',
    'compiled',
    { timeout: 180_000 },
  )
}

/** Download the compiled file, through the approximate confirmation. */
async function download(page: Page, scope: Locator) {
  await compileAction(scope, 'download').click()
  const downloading = page.waitForEvent('download')
  await compileAction(scope, 'confirm').click()
  const file: Download = await downloading
  return {
    name: file.suggestedFilename(),
    bytes: new Uint8Array(await readFile((await file.path())!)),
  }
}

/** The files in the OPFS `card` folder, by name, as hex digests. */
async function cardFiles(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const card = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('card', { create: true })
    const files: Record<string, string> = {}
    for await (const [name, handle] of card.entries()) {
      if (handle.kind !== 'file') continue
      const bytes = await (
        await (handle as FileSystemFileHandle).getFile()
      ).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      files[name] = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
    }
    return files
  })
}

test('downloads a LUMIX file under the card name its library claims: a second look of one title takes the suffix', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(600_000)
  const page = await openDesktop(browser, testInfo)
  const plain = await keep(page, 'plain-display.cube', identity)
  await compileLumix(plain)
  const first = await download(page, plain)
  expect(first.name).toBe('PLAINDIS.CUBE')

  const other = await keep(page, 'lifted-display.cube', lifted)
  await compileLumix(other)
  const second = await download(page, other)
  const secondSha = sha256(Buffer.from(second.bytes))
  expect(second.name).toBe(`PLAI${secondSha.slice(0, 4).toUpperCase()}.CUBE`)

  const kept = await storedCompiles(page)
  expect(kept.cardNames).toEqual({
    'PLAINDIS.CUBE': sha256(Buffer.from(first.bytes)),
    [second.name]: secondSha,
  })
  // A browser that cannot write to a folder offers no card.
  if (!testInfo.project.name.includes('chromium'))
    await expect(compileAction(other, 'card')).toHaveCount(0)
})

test('writes a LUMIX file to a card root without replacing a file there, reads it back, and finds it there again', async ({
  browser,
}, testInfo) => {
  test.skip(
    !testInfo.project.name.includes('chromium'),
    'Only Chromium writes to a folder the user picks.',
  )
  testInfo.setTimeout(600_000)
  const page = await openDesktop(browser, testInfo)
  // The card holds a DCIM folder and another file under the look's name.
  await page.evaluate(async () => {
    const card = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('card', { create: true })
    await card.getDirectoryHandle('DCIM', { create: true })
    const writable = await (
      await card.getFileHandle('plaindis.cube', { create: true })
    ).createWritable()
    await writable.write('someone else')
    await writable.close()
  })
  const before = await cardFiles(page)

  const scope = await keep(page, 'plain-display.cube', identity)
  await compileLumix(scope)
  const offered = await download(page, scope)
  expect(offered.name).toBe('PLAINDIS.CUBE')
  const sha = sha256(Buffer.from(offered.bytes))
  const suffixed = `PLAI${sha.slice(0, 4).toUpperCase()}.CUBE`

  const card = scope.locator('[data-raw-look-compile-card]')
  await compileAction(scope, 'card').click()
  await compileAction(scope, 'confirm').click()
  await expect(card).toHaveAttribute('data-raw-look-compile-card', 'written')
  await expect(card).toHaveText(`Wrote ${suffixed} to the card's root.`)
  expect(await cardFiles(page)).toEqual({ ...before, [suffixed]: sha })

  // The same file again is the one already there.
  await compileAction(scope, 'card').click()
  await compileAction(scope, 'confirm').click()
  await expect(card).toHaveText(`The card already holds ${suffixed}.`)
  expect(await cardFiles(page)).toEqual({ ...before, [suffixed]: sha })

  const kept = await storedCompiles(page)
  expect(kept.cardNames).toEqual({ 'PLAINDIS.CUBE': sha, [suffixed]: sha })
  expect(kept.compilations.map((entry) => entry.artifact_sha256)).toContain(sha)
})
