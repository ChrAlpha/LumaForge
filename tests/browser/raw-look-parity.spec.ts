import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type {
  Browser,
  BrowserContext,
  Download,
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
  sha256,
  storedCompiles,
} from './support/files'
import { readCanvas } from './support/frames'
import { prepareLab } from './support/lab'
import { lmfgResult, requireBuiltLmfg } from './support/lmfg'

// Parity with lmfg: what the page keeps, compiles and draws is what the
// built `lmfg` makes of the same look. Identities are exact on every
// engine; on Chromium, which runs V8 as Node does, compiled files are the
// same bytes. Reports are measurements: Chromium's V8 and Node's differ in
// the last bits of their math, so their statistics differ by about 1e-14
// and so do their digests; on every engine lmfg accepts the page's file
// under the page's report by the reproduction rule. None of this needs a
// RAW.

type Target = 'panasonic-lumix-cube' | 'adobe-rgbtable-xmp'

const DISPLAY = [
  '# LUMAFORGE_ROLE=display-look',
  '# LUMAFORGE_INPUT_PROFILE=display-srgb',
]
/** A display look that moves every channel: a mild S-curve. */
const curve = (value: number) =>
  value * value * (3 - 2 * value) * 0.8 + value * 0.2
const encoder = new TextEncoder()
/** The strength a look from a file lands at (Standard). */
const STANDARD = 0.7

const contexts: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

/** A desktop page on either engine, with the audit catalog listed. */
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
  await serveAuditCatalog(page)
  await page.goto(`/raw?luts=${encodeURIComponent(AUDIT_CATALOG_URL)}`)
  return page
}

const card = (page: Page) => page.locator('[data-tool-card="look"]')
const action = (page: Page, name: string) =>
  card(page).locator(`[data-raw-look-action="${name}"]`)
const compileAction = (page: Page, name: string) =>
  card(page).locator(`[data-raw-look-compile-action="${name}"]`)

async function keptLookSha(page: Page) {
  await expect(card(page).locator('[data-raw-look-standing]')).toHaveText(
    'Kept',
    { timeout: 60_000 },
  )
  return (await card(page)
    .locator('[data-raw-look-fact="identity"] span[title]')
    .getAttribute('title'))!
}

/** The look's Export, saved to `directory`: its source and its contract file. */
async function exportLook(page: Page, directory: string) {
  const downloads: Download[] = []
  const collect = (download: Download) => void downloads.push(download)
  page.on('download', collect)
  await action(page, 'export').click()
  await expect.poll(() => downloads.length).toBe(2)
  page.off('download', collect)
  const saved = await Promise.all(
    downloads.map(async (download) => {
      const path = join(directory, download.suggestedFilename())
      await download.saveAs(path)
      return path
    }),
  )
  const contract = saved.find((path) => path.endsWith('.contract.json'))!
  const source = saved.find((path) => path !== contract)!
  return { source, contract }
}

/** Compile the kept look in the page at full strength and take the file. */
async function compileInPage(page: Page, target: Target, directory: string) {
  await card(page).locator(`[data-compile-target="${target}"]`).click()
  if (target === 'adobe-rgbtable-xmp')
    await card(page).locator('[data-compile-grid="32"]').click()
  await compileAction(page, 'compile').click()
  await expect(card(page).locator('[data-raw-look-compile]')).toHaveAttribute(
    'data-raw-look-compile',
    'compiled',
    { timeout: 180_000 },
  )
  const downloading = page.waitForEvent('download')
  await compileAction(page, 'download').click()
  if (await compileAction(page, 'confirm').isVisible())
    await compileAction(page, 'confirm').click()
  const download = await downloading
  const path = join(directory, `page-${target}-${download.suggestedFilename()}`)
  await download.saveAs(path)
  const sha = sha256(await readFile(path))
  const { compilations, reports } = await storedCompiles(page)
  const taken = compilations.find((entry) => entry.artifact_sha256 === sha)!
  const report = reports.find(
    (entry) => entry.report_sha256 === taken.report_sha256,
  )!
  const reportPath = join(directory, `page-${target}-report.json`)
  await writeFile(reportPath, JSON.stringify(report.report))
  return {
    path,
    sha,
    report: report.report as {
      target: { id: string }
      reference: { intensity: number }
    },
    reportSha: taken.report_sha256,
    reportPath,
  }
}

type CompileResult = { artifact: { sha256: string } }
type VerifyResult = {
  results: Array<{
    recorded_report_sha256: string | null
    comparison: { status: string } | null
  }>
}

/**
 * Compile `look` (an ID in the workspace or a record path) with lmfg as the
 * page did, and hold the page's file to it: the same bytes on Chromium, and
 * on every engine lmfg's verification of the page's file under the page's
 * report.
 */
async function expectCompileParity(
  testInfo: TestInfo,
  workspace: string,
  look: string,
  target: Target,
  page: Awaited<ReturnType<typeof compileInPage>>,
) {
  // The page's file is the compile asked for: this target, at full strength.
  expect(page.report.target.id).toBe(target)
  expect(page.report.reference.intensity).toBe(1)
  const cli = await lmfgResult<CompileResult>(workspace, [
    'look',
    'compile',
    look,
    '--target',
    target,
    '--intensity',
    '1',
    '--accept-approximate',
    ...(target === 'adobe-rgbtable-xmp' ? ['--target-option', 'grid=32'] : []),
  ])
  if (testInfo.project.name.includes('chromium'))
    expect(page.sha, `${target} artifact`).toBe(cli.artifact.sha256)
  // Verified against the page's own report, not afresh or against lmfg's.
  const verified = await lmfgResult<VerifyResult>(workspace, [
    'look',
    'verify',
    '--artifact',
    page.path,
    '--look',
    look,
    '--report',
    page.reportPath,
  ])
  expect(verified.results).toHaveLength(1)
  const [result] = verified.results
  expect(result.recorded_report_sha256).toBe(page.reportSha)
  expect(['match', 'borderline']).toContain(result.comparison?.status)
}

/** The RGBA a reference canvas holds, as a SHA-256 taken in the page. */
async function canvasSha(page: Page, name: string) {
  return (await readCanvas(page.getByRole('img', { name, exact: true }))).hash
}

type LookCompiler = typeof import('../../packages/look-compiler/src/index')
type RenderPreview =
  typeof import('../../packages/render-engine/src/preview/index')
type ColorRuntime = typeof import('../../packages/luma-color-runtime/src/index')

/** A built package entry: their sources read package manifests, which Playwright's loader does not take. */
function built<T>(entry: string): Promise<T> {
  return import(new URL(`../../packages/${entry}`, import.meta.url).href)
}

/**
 * The reference frame rendered in Node through the built render engine,
 * without a look and with `cube` at `intensity`, as SHA-256s of the RGBA.
 */
async function nodeReferenceRenders(cube: Uint8Array, intensity: number) {
  const compiler = await built<LookCompiler>('look-compiler/dist/index.js')
  const preview = await built<RenderPreview>('render-engine/dist/preview.js')
  const color = await built<ColorRuntime>('luma-color-runtime/dist/index.js')
  const parsed = await compiler.parseLookSource(
    {
      filename: 'parity-display.cube',
      sha256: sha256(Buffer.from(cube)),
      bytes: cube,
    },
    'cube',
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const resolved = compiler.resolveLookSource(parsed.value)
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  const decoded = await preview.decodeReferenceFrame(
    new Uint8Array(
      await readFile(
        resolve('src/modules/raw-processor/assets/reference-frame.bin'),
      ),
    ),
  )
  if (decoded.kind !== 'frame') throw new Error(decoded.message)
  const { header, data } = decoded.frame
  const render = (
    look: typeof resolved.value.look | null,
    strength: number,
  ) => {
    const { graph } = preview.resolvePreviewColorPlan({
      intent: { ...color.NEUTRAL_USER_COLOR_INTENT, intensity: strength },
      look,
      rawRenderExposure: header.raw_render_exposure,
    })
    const rgba = preview.renderCpuPreviewFrame({
      data,
      width: header.width,
      height: header.height,
      graph,
    })
    return createHash('sha256').update(rgba).digest('hex')
  }
  return {
    without: render(null, 0),
    with: render(resolved.value.look, intensity),
  }
}

test('keeps, compiles and draws looks as lmfg does: identities exact, files verified, and on V8 the same bytes', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(900_000)
  await requireBuiltLmfg()
  const workspace = testInfo.outputPath('lmfg')
  const downloads = testInfo.outputPath('downloads')
  await mkdir(workspace, { recursive: true })
  await mkdir(downloads, { recursive: true })
  const page = await openDesktop(browser, testInfo)

  const display = encoder.encode(
    [...DISPLAY, createCube('Parity Display', curve)].join('\n'),
  )
  const [cardTitle, ...cardTable] = createCube('Parity Card', curve, 9).split(
    '\n',
  )
  const lumix = encoder.encode(
    [cardTitle, '#LUMIXPHOTOSTYLE VLOG', ...cardTable].join('\n'),
  )
  const xmp = new Uint8Array(
    await readFile(
      resolve('packages/look-compiler/src/testing/neon-pink-and-blue.xmp'),
    ),
  )
  const recipe = encoder.encode(
    JSON.stringify({
      schema: 'lumaforge.recipe.v1',
      title: 'Parity Recipe',
      size: 9,
      control_points: [{ source: [0.8, 0.6, 0.5], target: [0.84, 0.6, 0.46] }],
    }),
  )
  const sources: Array<{
    name: string
    bytes: Uint8Array
    targets: Target[]
    /** A V-Log card fixes its input; its output is the user's. */
    chooseOutput?: true
  }> = [
    {
      name: 'parity-display.cube',
      bytes: display,
      targets: ['adobe-rgbtable-xmp', 'panasonic-lumix-cube'],
    },
    {
      name: 'PARITY.CUBE',
      bytes: lumix,
      targets: ['panasonic-lumix-cube'],
      chooseOutput: true,
    },
    { name: 'neon.xmp', bytes: xmp, targets: ['adobe-rgbtable-xmp'] },
    {
      name: 'parity-recipe.json',
      bytes: recipe,
      targets: ['panasonic-lumix-cube'],
    },
  ]

  for (const source of sources) {
    await page
      .locator(LOOK_FILE_INPUT)
      .first()
      .setInputFiles({
        name: source.name,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(source.bytes),
      })
    if (source.chooseOutput) {
      await card(page)
        .getByRole('button', { name: 'Choose output' })
        .click({ timeout: 60_000 })
      const contracts = page.getByRole('dialog', {
        name: 'LUT contract browser',
      })
      await contracts.getByRole('searchbox').fill('Display sRGB')
      await contracts
        .getByRole('button', { name: 'Use Display sRGB as LUT output' })
        .click()
      await action(page, 'keep').click()
    }
    await expect(
      card(page).locator('[data-raw-look-fact="source"]'),
    ).toContainText(source.name, { timeout: 60_000 })
    const lookSha = await keptLookSha(page)

    // The page's Export is the untouched source, which lmfg ingests with
    // its contract file to the same look.
    const exported = await exportLook(page, downloads)
    expect(new Uint8Array(await readFile(exported.source))).toEqual(
      source.bytes,
    )
    const ingested = await lmfgResult<{ look_sha256: string }>(workspace, [
      'look',
      'ingest',
      exported.source,
      '--contract',
      exported.contract,
    ])
    expect(ingested.look_sha256, source.name).toBe(lookSha)

    if (source.bytes === display) {
      // At the default strength a file look lands at, the reference stage
      // draws the frame and the look as Node renders the committed asset,
      // and as `pnpm reference-frame:check` holds lmfg to.
      const node = await nodeReferenceRenders(display, STANDARD)
      await expect
        .poll(() => canvasSha(page, 'Reference scene'), { timeout: 30_000 })
        .toBe(node.without)
      await expect
        .poll(() => canvasSha(page, 'Reference scene with Parity Display'), {
          timeout: 30_000,
        })
        .toBe(node.with)
    }

    // At full strength, as lmfg compiles by default.
    const strength = card(page).getByRole('slider', { name: 'Strength' })
    await strength.focus()
    await strength.press('End')

    for (const target of source.targets)
      await expectCompileParity(
        testInfo,
        workspace,
        lookSha,
        target,
        await compileInPage(page, target, downloads),
      )
  }

  // A catalog look carries its entry's title, which Export (the source and
  // its contract) does not: the source re-ingests as the same look under
  // the file's title, and lmfg compiles the record the page keeps.
  await page
    .locator('[data-raw-look-library-column]')
    .getByRole('button', { name: 'Open Catalog from example.com' })
    .click()
  await page
    .getByRole('dialog', { name: 'Catalog from example.com LUTs' })
    .getByRole('button', { name: `Load ${AUDIT_LOOK_TITLE}` })
    .click()
  await expect(card(page)).toContainText(AUDIT_LOOK_TITLE)
  await action(page, 'keep').click()
  const catalogSha = await keptLookSha(page)
  const exported = await exportLook(page, downloads)
  // The entry's untouched asset, titled inside by its cube.
  expect(new Uint8Array(await readFile(exported.source))).toEqual(
    encoder.encode(createCube('Catalog Fixture')),
  )
  const ingested = await lmfgResult<{ look_sha256: string; title: string }>(
    workspace,
    ['look', 'ingest', exported.source, '--contract', exported.contract],
  )
  expect(ingested.look_sha256).toBe(catalogSha)
  expect(ingested.title).toBe('Catalog Fixture')
  const kept = await page.evaluate(
    (id) =>
      new Promise<{ record: { title: string }; source: number[] }>(
        (done, fail) => {
          const opening = indexedDB.open('lumaforge-looks')
          opening.onerror = () => fail(opening.error)
          opening.onsuccess = () => {
            const db = opening.result
            const transaction = db.transaction(['looks', 'sources'])
            const looks = transaction.objectStore('looks').get(id)
            looks.onsuccess = () => {
              const { record } = looks.result as {
                record: {
                  title: string
                  provenance: { source: { asset_sha256: string } }
                }
              }
              const sources = transaction
                .objectStore('sources')
                .get(record.provenance.source.asset_sha256)
              sources.onsuccess = () => {
                db.close()
                done({
                  record,
                  source: Array.from(
                    new Uint8Array(
                      (sources.result as { bytes: ArrayBuffer }).bytes,
                    ),
                  ),
                })
              }
            }
          }
        },
      ),
    catalogSha,
  )
  // The record the page keeps carries the entry's title.
  expect(kept.record.title).toBe(AUDIT_LOOK_TITLE)
  // A workspace of its own: one holding the re-ingested look compiles under
  // that record, titled by the file.
  const catalogWorkspace = testInfo.outputPath('lmfg-catalog')
  await mkdir(catalogWorkspace, { recursive: true })
  const recordDirectory = testInfo.outputPath('catalog-record')
  await mkdir(recordDirectory, { recursive: true })
  const recordPath = join(recordDirectory, 'look.json')
  await writeFile(recordPath, JSON.stringify(kept.record))
  await writeFile(
    join(recordDirectory, 'source.cube'),
    Uint8Array.from(kept.source),
  )
  const strength = card(page).getByRole('slider', { name: 'Strength' })
  await strength.focus()
  await strength.press('End')
  await expectCompileParity(
    testInfo,
    catalogWorkspace,
    recordPath,
    'panasonic-lumix-cube',
    await compileInPage(page, 'panasonic-lumix-cube', downloads),
  )
})
