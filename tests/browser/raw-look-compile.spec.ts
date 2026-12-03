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

import {
  createCube,
  sha256,
  storedCompiles,
  storedLookContracts,
} from './support/files'
import {
  keepFromFooter,
  lookStrip,
  moveAwayFromToasts,
  openLab,
  prepareLab,
} from './support/lab'

// Compile in the browser: a kept look, compiled on a worker of its own for
// a LUMIX card or Camera Raw at the page's strength, is gated by its
// verdict before any download, and the file it gives verifies in Node
// against the same look. None of this needs a RAW.

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
/** An identity display look: exact as a Camera Raw table, approximate as a LUMIX bake. */
const identity = [...DISPLAY, createCube('Plain Display')].join('\n')
/** Four flat steps: Camera Raw keeps its nodes, a LUMIX bake refuses. */
const steps = [
  ...DISPLAY,
  createCube('Four Steps', (value) => Math.round(value * 3) / 3),
].join('\n')

const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/** A desktop page on either browser; the WebKit project emulates an iPhone. */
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
  await page.goto('/raw')
  return page
}

const compileSection = (scope: Page | Locator) =>
  scope.locator('[data-raw-look-compile]')
const compileAction = (scope: Page | Locator, name: string) =>
  scope.locator(`[data-raw-look-compile-action="${name}"]`)

type LookCompiler = typeof import('../../packages/look-compiler/src/index')

/**
 * The compiler as `pnpm cli:build:deps` builds it for `lmfg`: its source
 * reads its package manifests in a way Playwright's loader does not take.
 */
async function builtCompiler(): Promise<LookCompiler> {
  return import(
    new URL('../../packages/look-compiler/dist/index.js', import.meta.url).href
  )
}

/**
 * The look the page compiled, rebuilt in Node as `lmfg look ingest <source>
 * --contract <file>` reads it: from the source and contract file the page's
 * Export saves.
 */
async function exportedLook(page: Page, scope: Page | Locator) {
  const downloads: Download[] = []
  const collect = (download: Download) => void downloads.push(download)
  page.on('download', collect)
  await scope.locator('[data-raw-look-action="export"]').click()
  await expect.poll(() => downloads.length).toBe(2)
  page.off('download', collect)
  const [source, contract] = await Promise.all(
    downloads
      .toSorted((a, b) =>
        a.suggestedFilename().endsWith('.contract.json')
          ? 1
          : b.suggestedFilename().endsWith('.contract.json')
            ? -1
            : 0,
      )
      .map(downloaded),
  )
  const {
    ContractFileSchema,
    contractFileSelection,
    parseLookSource,
    resolveLookSource,
  } = await builtCompiler()
  const parsed = await parseLookSource(
    {
      filename: source.name,
      sha256: sha256(Buffer.from(source.bytes)),
      bytes: source.bytes,
    },
    'cube',
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const resolved = resolveLookSource(parsed.value, {
    contract: contractFileSelection(
      ContractFileSchema.parse(
        JSON.parse(new TextDecoder().decode(contract.bytes)),
      ),
    ),
  })
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  return resolved.value.look
}

/** Compile in `scope` for `target`, and wait for its verdict. */
async function compile(
  scope: Page | Locator,
  target: string,
  options: { grid?: 32 | 64 } = {},
) {
  await scope.locator(`[data-compile-target="${target}"]`).click()
  if (options.grid)
    await scope.locator(`[data-compile-grid="${options.grid}"]`).click()
  await compileAction(scope, 'compile').click()
  await expect(compileSection(scope)).not.toHaveAttribute(
    'data-raw-look-compile',
    'running',
    { timeout: 180_000 },
  )
}

async function downloaded(download: Download) {
  return {
    name: download.suggestedFilename(),
    bytes: new Uint8Array(await readFile((await download.path())!)),
  }
}

/** The verdict a fresh measurement in Node gives the file, at full strength. */
async function nodeVerdict(
  look: Awaited<ReturnType<typeof exportedLook>>,
  bytes: Uint8Array,
) {
  const { verifyArtifact } = await builtCompiler()
  const { report } = await verifyArtifact(look, bytes)
  return report.verdict
}

/**
 * The identity display look kept on `surface`'s look page at full strength,
 * as `lmfg` compiles it: the desktop look card, or the phone's look page in
 * the Looks sheet.
 */
async function keepIdentity(
  surface: 'desktop' | 'phone',
  browser: Browser,
  phonePage: Page,
  testInfo: TestInfo,
): Promise<{ page: Page; scope: Locator }> {
  const file = {
    name: 'plain-display.cube',
    mimeType: 'text/plain',
    buffer: Buffer.from(identity),
  }
  if (surface === 'desktop') {
    const page = await openDesktop(browser, testInfo)
    await page
      .locator('input[type="file"][accept=".cube,.xmp,.json"]')
      .first()
      .setInputFiles(file)
    const scope = page.locator('[data-tool-card="look"]')
    await expect(scope.locator('[data-raw-look-standing="kept"]')).toBeVisible({
      timeout: 60_000,
    })
    // Compile bakes the strength the page sets: full, as `lmfg` does.
    const strength = scope.getByRole('slider', { name: 'Strength' })
    await strength.focus()
    await strength.press('End')
    return { page, scope }
  }
  await openLab(phonePage, testInfo, { surface: 'mobile' })
  await phonePage.locator('[data-mobile-look-import-input]').setInputFiles(file)
  const tile = lookStrip(phonePage).getByRole('button', {
    name: 'Open the page of Plain Display',
  })
  await expect(tile).toBeVisible({ timeout: 60_000 })
  const strength = phonePage
    .locator('[data-mobile-look-strength]')
    .getByRole('slider', { name: 'Strength' })
  await strength.focus()
  await strength.press('End')
  await tile.click()
  return {
    page: phonePage,
    scope: phonePage.locator('[data-mobile-looks-view="look"]'),
  }
}

for (const surface of ['desktop', 'phone'] as const) {
  test(`${surface}: compiles a kept look for Camera Raw and LUMIX, gated by its verdict, into files Node verifies`, async ({
    browser,
    page: phonePage,
  }, testInfo) => {
    testInfo.setTimeout(600_000)
    const { page, scope } = await keepIdentity(
      surface,
      browser,
      phonePage,
      testInfo,
    )
    await expect(compileSection(scope)).toContainText('this look at 100%')
    const look = await exportedLook(page, scope)

    // Camera Raw keeps an identity display table exactly at either grid: it
    // downloads at once.
    await compile(scope, 'adobe-rgbtable-xmp', {
      grid: surface === 'desktop' ? 64 : 32,
    })
    await expect(scope.locator('[data-compile-verdict]')).toHaveAttribute(
      'data-compile-verdict',
      'exact',
    )
    await expect(scope.locator('[data-compile-stats]')).toHaveText(
      'ΔE00 p50 0.00 · p95 0.00',
    )
    let downloading = page.waitForEvent('download')
    await compileAction(scope, 'download').click()
    const profile = await downloaded(await downloading)
    expect(profile.name).toBe('Plain-Display.xmp')
    expect(await nodeVerdict(look, profile.bytes)).toBe('exact')

    // A LUMIX bake of it is approximate: the file waits for a confirmation.
    await compile(scope, 'panasonic-lumix-cube')
    await expect(scope.locator('[data-compile-verdict]')).toHaveAttribute(
      'data-compile-verdict',
      'approximate',
    )
    await compileAction(scope, 'download').click()
    await expect(scope.locator('[data-raw-look-compile-confirm]')).toBeVisible()
    downloading = page.waitForEvent('download')
    await compileAction(scope, 'confirm').click()
    const card = await downloaded(await downloading)
    expect(card.name).toBe('PLAINDIS.CUBE')
    expect(await nodeVerdict(look, card.bytes)).toBe('approximate')

    // The library keeps both reports and the two files taken.
    const kept = await storedCompiles(page)
    expect(kept.reports).toHaveLength(2)
    expect(kept.compilations.map((entry) => entry.filename).toSorted()).toEqual(
      ['PLAINDIS.CUBE', 'Plain-Display.xmp'],
    )
    expect(
      kept.compilations.map((entry) => entry.artifact_sha256).toSorted(),
    ).toEqual(
      [
        sha256(Buffer.from(profile.bytes)),
        sha256(Buffer.from(card.bytes)),
      ].toSorted(),
    )
  })
}

const verifySection = (scope: Locator) =>
  scope.locator('[data-raw-look-verify]')

/**
 * Verify `file` against the look on `scope`'s page. The caller waits for
 * the answer it expects, up to `MEASURED`: an earlier answer may still
 * show while this one starts.
 */
async function verifyFile(
  scope: Locator,
  file: { name: string; bytes: Uint8Array },
) {
  await scope.locator('[data-raw-look-verify-input]').setInputFiles({
    name: file.name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(file.bytes),
  })
}
const MEASURED = { timeout: 180_000 }

for (const surface of ['desktop', 'phone'] as const) {
  test(`${surface}: verifies a file taken from a kept look against its report, any other afresh as Node measures it, and refuses a file no target reads`, async ({
    browser,
    page: phonePage,
  }, testInfo) => {
    testInfo.setTimeout(600_000)
    const { page, scope } = await keepIdentity(
      surface,
      browser,
      phonePage,
      testInfo,
    )
    const look = await exportedLook(page, scope)

    // A Camera Raw profile taken from the page matches the report it was
    // taken with.
    await compile(scope, 'adobe-rgbtable-xmp')
    const downloading = page.waitForEvent('download')
    await compileAction(scope, 'download').click()
    const profile = await downloaded(await downloading)
    await verifyFile(scope, profile)
    await expect(verifySection(scope)).toHaveAttribute(
      'data-raw-look-verify',
      'verified',
      MEASURED,
    )
    await expect(scope.locator('[data-verify-file]')).toHaveText(
      'Plain-Display.xmp · Camera Raw (.xmp)',
    )
    await expect(scope.locator('[data-verify-status]')).toHaveAttribute(
      'data-verify-status',
      'match',
    )
    await expect(scope.locator('[data-verify-status]')).toContainText(
      'Taken as Plain-Display.xmp: recorded Exact, measured Exact.',
    )

    // A LUMIX card file `lmfg` would compile from the exported look was
    // never taken here: the page measures it afresh, to Node's verdict.
    const { compileLook, panasonicLumixCube } = await builtCompiler()
    const compiled = await compileLook(look, panasonicLumixCube, {
      title: 'Plain Display',
      intensity: 1,
      acceptApproximate: true,
    })
    const card = compiled.artifact!.bytes
    await verifyFile(scope, { name: 'PLAINDIS.CUBE', bytes: card })
    await expect(scope.locator('[data-verify-status]')).toHaveAttribute(
      'data-verify-status',
      'fresh',
      MEASURED,
    )
    await expect(scope.locator('[data-verify-verdict]')).toHaveAttribute(
      'data-verify-verdict',
      await nodeVerdict(look, card),
    )

    // Bytes no target reads measure nothing.
    await verifyFile(scope, {
      name: 'notes.cube',
      bytes: new TextEncoder().encode('Not a look file.'),
    })
    await expect(verifySection(scope)).toHaveAttribute(
      'data-raw-look-verify',
      'refused',
      MEASURED,
    )
    await expect(scope.locator('[data-verify-refusal]')).toHaveText(
      'This is not a LUMIX card file or a Camera Raw profile.',
    )
  })
}

test('refuses a LUMIX bake that misses the look, offering no file, and keeps its report', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(300_000)
  const page = await openDesktop(browser, testInfo)
  await page
    .locator('input[type="file"][accept=".cube,.xmp,.json"]')
    .first()
    .setInputFiles({
      name: 'four-steps.cube',
      mimeType: 'text/plain',
      buffer: Buffer.from(steps),
    })
  const scope = page.locator('[data-tool-card="look"]')
  await expect(scope.locator('[data-raw-look-standing="kept"]')).toBeVisible({
    timeout: 60_000,
  })
  await compile(scope, 'panasonic-lumix-cube')
  await expect(compileSection(scope)).toHaveAttribute(
    'data-raw-look-compile',
    'refused',
  )
  await expect(scope.locator('[data-compile-verdict]')).toHaveAttribute(
    'data-compile-verdict',
    'refused',
  )
  await expect(compileAction(scope, 'download')).toHaveCount(0)
  await expect(scope.locator('[data-compile-refusal]')).toHaveText(
    'The file would miss the look by more than the target allows, so none is made.',
  )
  const kept = await storedCompiles(page)
  expect(kept.reports).toHaveLength(1)
  expect(kept.compilations).toEqual([])
})

test('phone: keeps a new contract beside a look files were compiled from', async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(600_000)
  await openLab(page, testInfo, { surface: 'mobile' })
  // A cube waiting for its contract; its recommended input completes it.
  await page.locator('[data-mobile-look-import-input]').setInputFiles({
    name: 'Panasonic VLog to Rec709.cube',
    mimeType: 'text/plain',
    buffer: Buffer.from(createCube('Plain')),
  })
  const input = page.getByRole('region', { name: 'Plain: input' })
  await expect(input).toBeVisible({ timeout: 60_000 })
  await input
    .getByRole('group', { name: 'Recommended input' })
    .getByRole('button')
    .first()
    .click()
  await keepFromFooter(page)
  await expect.poll(() => storedLookContracts(page)).toHaveLength(1)

  // A LUMIX card file compiled from it, close to the look, and taken.
  await lookStrip(page)
    .getByRole('button', { name: 'Open the page of Plain' })
    .click()
  const sheet = page.locator('[data-mobile-looks-view="look"]')
  await compile(sheet, 'panasonic-lumix-cube')
  await expect(sheet.locator('[data-compile-verdict]')).toHaveAttribute(
    'data-compile-verdict',
    'close',
  )
  const downloading = page.waitForEvent('download')
  await compileAction(sheet, 'download').click()
  await downloading
  await expect
    .poll(async () => (await storedCompiles(page)).compilations)
    .toHaveLength(1)

  // Another output, kept: the compiled look stays beside the new one.
  await moveAwayFromToasts(page)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 15_000,
  })
  await sheet.getByRole('button', { name: 'Change LUT contract' }).click()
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
  await keepFromFooter(page)
  await expect(
    page.getByText(
      'The look it was opened as stays: files were compiled from it.',
    ),
  ).toBeVisible()
  await expect.poll(() => storedLookContracts(page)).toHaveLength(2)
})
