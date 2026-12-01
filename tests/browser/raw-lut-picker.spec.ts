import { Buffer } from 'node:buffer'

import type { Page, TestInfo } from '@playwright/test'
import { expect, test } from '@playwright/test'

import {
  createCube,
  expectStoredP3Contract,
  LOOK_FILE_INPUT,
  recordedContract,
  storedLookContracts,
} from './support/files'
import { gateRawFixture, PUBLIC_DNG } from './support/fixtures'
import {
  exportSurface,
  isChromium,
  keepFromFooter,
  loadRaw,
  openLab,
  openTool,
} from './support/lab'

async function importCube(
  page: Page,
  info: TestInfo,
  source: string,
  name = 'QuuxZaf.cube',
) {
  const desktop = isChromium(info)
  const raw = gateRawFixture(info, PUBLIC_DNG)
  await openLab(page, info, { surface: desktop ? 'desktop' : 'mobile' })
  await loadRaw(page, raw)
  await page
    .locator(desktop ? LOOK_FILE_INPUT : '[data-mobile-look-import-input]')
    .first()
    .setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(source),
    })
  const dialog = page.getByRole('dialog', { name: 'LUT contract browser' })
  return {
    change: page.getByRole('button', {
      name: desktop ? 'Change LUT contract' : /^Edit color contract for/,
    }),
    input: desktop ? dialog : page.getByRole('region', { name: /: input$/ }),
    output: desktop ? dialog : page.getByRole('region', { name: /: output$/ }),
  }
}

/**
 * A contract chosen on either surface is a trial; Keep stores it, on the
 * desktop look page or in the mobile Look deck's footer.
 */
async function keepLook(page: Page, info: TestInfo) {
  if (!isChromium(info)) {
    await keepFromFooter(page)
    return
  }
  await page.locator('[data-raw-look-action="keep"]').click()
  await expect(page.locator('[data-raw-look-standing="kept"]')).toBeVisible()
}

async function capture(page: Page, info: TestInfo, name: string) {
  await expect(
    page.locator('[data-sonner-toast][data-visible="true"]'),
  ).toHaveCount(0, { timeout: 30_000 })
  await page.screenshot({ path: info.outputPath(name), animations: 'disabled' })
}

async function importToSummary(page: Page, info: TestInfo, name: string) {
  const { input, output } = await importCube(
    page,
    info,
    createCube('QuuxZaf'),
    name,
  )
  const desktop = isChromium(info)
  if (!desktop)
    await input.getByRole('button', { name: 'Back to looks' }).click()
  const summary = page.locator(
    desktop ? '[data-tool-card="look"]' : '[data-mobile-look-footer]',
  )
  const apply = summary.getByRole('button', {
    name: desktop ? 'Use this contract' : /Apply$/,
  })
  return { summary, apply, output }
}

test('the LUT summary names both signals of a tagged Display P3 cube', async ({
  page,
}, info) => {
  const cube = [
    '# LUMAFORGE_ROLE=display-look',
    '# LUMAFORGE_INPUT_GAMUT=display-p3',
    '# LUMAFORGE_INPUT_TRANSFER=srgb',
    '# LUMAFORGE_INPUT_RANGE=full',
    '# LUMAFORGE_OUTPUT_GAMUT=display-p3',
    '# LUMAFORGE_OUTPUT_TRANSFER=srgb',
    '# LUMAFORGE_OUTPUT_RANGE=full',
    createCube('Tagged look'),
  ].join('\n')
  const { change } = await importCube(page, info, cube, 'p3.cube')
  const signal = 'Display P3 / sRGB'
  if (isChromium(info)) {
    const rail = page.locator('[data-tool-card="look"]')
    for (const term of ['LUT input:', 'LUT output:']) {
      const row = rail
        .locator('p')
        .filter({ has: page.getByText(term, { exact: true }) })
      await expect(row.getByText(signal, { exact: true })).toBeVisible()
    }
  } else {
    await expect(change).toHaveText(`${signal} → ${signal}`)
    await expect(change).toHaveAccessibleName(
      `Edit color contract for ${signal} → ${signal}`,
    )
  }
  await capture(page, info, 'tagged-p3-summary.png')
})

test('the LUT summary opens Output for an input-only Display P3 suggestion', async ({
  page,
}, info) => {
  const { summary, apply, output } = await importToSummary(
    page,
    info,
    'Display P3.cube',
  )
  await expect(summary).toContainText('Display P3 / sRGB')
  await expect(apply).toHaveCount(0)
  const choose = summary.getByRole('button', {
    name: isChromium(info) ? 'Choose output' : 'Recommended: Display P3 / sRGB',
  })
  await choose.scrollIntoViewIfNeeded()
  await capture(page, info, 'p3-summary.png')
  await choose.click()
  const p3 = output.getByRole('button', {
    name: 'Use Display P3 / sRGB as LUT output',
  })
  await expect(p3).toHaveAttribute('aria-pressed', 'true')
  await p3.click()
  await expect(output).toBeHidden()
  await keepLook(page, info)
  await expectStoredP3Contract(page, 'display-look', 'display-p3', 'srgb')
})

test('the LUT summary applies a complete V-Log to Rec.709 suggestion in one tap', async ({
  page,
}, info) => {
  const { apply } = await importToSummary(
    page,
    info,
    'Panasonic VLog to Rec709.cube',
  )
  await apply.scrollIntoViewIfNeeded()
  await capture(page, info, 'vlog-rec709-summary.png')
  await apply.click()
  await expect(apply).toBeHidden()
  await keepLook(page, info)
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([
      recordedContract({
        role: 'combined-look-output',
        inputGamut: 'v-gamut',
        inputTransfer: 'v-log',
        inputRange: 'full',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'gamma24',
        outputRange: 'full',
      }),
    ])
})

test('edits the output of the applied input-only Panasonic V-Log suggestion', async ({
  page,
}, info) => {
  const { change, input, output } = await importCube(
    page,
    info,
    createCube('QuuxZaf'),
    'Panasonic VLog.cube',
  )
  if (isChromium(info)) await change.click()
  const hint = input
    .getByRole('group', { name: 'Recommended input' })
    .getByRole('button', { name: 'Use Panasonic V-Gamut / V-Log as LUT input' })
  await hint.click()
  const vlog = output.getByRole('button', {
    name: 'Use Panasonic V-Gamut / V-Log as LUT output',
  })
  await expect(vlog).toHaveAttribute('aria-pressed', 'true')
  await vlog.click()
  await expect(output).toBeHidden()
  const saved = {
    role: 'scene-creative',
    inputGamut: 'v-gamut',
    inputTransfer: 'v-log',
    inputRange: 'full',
    outputGamut: 'v-gamut',
    outputTransfer: 'v-log',
    outputRange: 'full',
  }
  await keepLook(page, info)
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([recordedContract(saved)])

  await change.click()
  const pressed = input.getByRole('button', { pressed: true })
  await expect(pressed).toHaveCount(1)
  await capture(page, info, 'vlog-input-reopened.png')
  await pressed.click()
  await expect(vlog).toBeVisible()
  await expect(vlog).toHaveAttribute('aria-pressed', 'true')
  const srgb = output.getByRole('button', {
    name: 'Use Display sRGB as LUT output',
  })
  await output.getByRole('searchbox').fill('Display sRGB')
  await srgb.scrollIntoViewIfNeeded()
  await capture(page, info, 'vlog-edit-output.png')
  await srgb.click()
  await expect(output).toBeHidden()
  // The library replaced the look it held with the one under the new
  // contract.
  await keepLook(page, info)
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([
      recordedContract({
        ...saved,
        role: 'combined-look-output',
        outputGamut: 'srgb-rec709',
        outputTransfer: 'srgb',
      }),
    ])
  await capture(page, info, 'vlog-display-srgb-applied.png')
})

test('reapplying the pressed V-Log and ACEScc rows retains the scene-light HDR rendition', async ({
  page,
}, info) => {
  const cube = [
    '# LUMAFORGE_ROLE=scene-creative',
    '# LUMAFORGE_INPUT_PROFILE=panasonic-vgamut-vlog',
    '# LUMAFORGE_OUTPUT_GAMUT=aces-ap1',
    '# LUMAFORGE_OUTPUT_TRANSFER=acescc',
    '# LUMAFORGE_OUTPUT_RANGE=full',
    createCube('QuuxZaf'),
  ].join('\n')
  const { change, input, output } = await importCube(page, info, cube)
  await change.click()
  const pressedInput = input.getByRole('button', { pressed: true })
  await expect(pressedInput).toHaveCount(1)
  await expect(pressedInput).toHaveAccessibleName(
    'Use Panasonic V-Gamut / V-Log as LUT input',
  )
  await pressedInput.click()
  const pressedOutput = output.getByRole('button', { pressed: true })
  await expect(pressedOutput).toHaveCount(1)
  await expect(pressedOutput).toHaveAccessibleName(
    'Use ACES AP1 / ACEScc as LUT output',
  )
  await output.getByRole('searchbox').fill('ACEScc')
  await pressedOutput.scrollIntoViewIfNeeded()
  await capture(page, info, 'scene-creative-output.png')
  await pressedOutput.click()
  await expect(output).toBeHidden()
  // The contract it was kept under, tried again, leaves it kept.
  await expect(
    page.locator('[data-raw-look-action="keep"], [data-mobile-look-keep]'),
  ).toHaveCount(0)
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([
      recordedContract({
        role: 'scene-creative',
        inputGamut: 'v-gamut',
        inputTransfer: 'v-log',
        inputRange: 'full',
        outputGamut: 'aces-ap1',
        outputTransfer: 'acescc',
        outputRange: 'full',
      }),
    ])
  await openTool(page, 'Export')
  const gainMap = exportSurface(page).getByRole('checkbox', {
    name: 'HDR gain map',
  })
  await expect(gainMap).toBeEnabled()
  await gainMap.check()
  await expect(gainMap).toBeChecked()
  await capture(page, info, 'scene-creative-hdr.png')
})

test('keeps the applied linear output pressed and explains an incompatible V-Log draft', async ({
  page,
}, info) => {
  const { change, input, output } = await importCube(
    page,
    info,
    createCube('QuuxZaf'),
  )
  const desktop = isChromium(info)
  if (desktop) await change.click()
  await input.getByRole('searchbox').fill('Display P3')
  await input
    .getByRole('button', {
      name: 'Use Display P3 / sRGB as LUT input',
      exact: true,
    })
    .click()
  await output.getByRole('searchbox').fill('Linear')
  const linear = output.getByRole('button', {
    name: 'Use sRGB / Linear as LUT output',
    exact: true,
  })
  await linear.click()
  await expect(output).toBeHidden()
  await keepLook(page, info)
  await expectStoredP3Contract(page, 'display-look', 'srgb-rec709', 'linear')

  await change.click()
  await input.getByRole('searchbox').fill('V-Log')
  await input
    .getByRole('button', {
      name: 'Use Panasonic V-Gamut / V-Log as LUT input',
      exact: true,
    })
    .click()
  await output.getByRole('searchbox').clear()
  await expect(output.getByRole('button', { pressed: true })).toHaveCount(1)
  await expect(linear).toHaveAttribute('aria-pressed', 'true')
  await expect(linear).toBeDisabled()
  await expect(linear).toHaveAccessibleDescription(
    'Linear output requires a display-look input.',
  )
  await output.getByRole('searchbox').fill('QuuxZaf')
  await expect(
    linear.getByText('Linear output requires a display-look input.'),
  ).toBeVisible()
  await capture(page, info, 'linear-output-disabled.png')
  if (desktop) {
    await output
      .getByRole('button', { name: 'Close LUT contract browser' })
      .click()
  } else {
    await output.getByRole('button', { name: 'Back to input' }).click()
    await input.getByRole('button', { name: 'Back to looks' }).click()
  }
  await expect(output).toBeHidden()
  // The draft was left, so the kept contract is the one still applied.
  await expect(
    page.locator('[data-raw-look-action="keep"], [data-mobile-look-keep]'),
  ).toHaveCount(0)
  await expectStoredP3Contract(page, 'display-look', 'srgb-rec709', 'linear')
  await change.click()
  await expect(
    input.getByRole('button', { pressed: true }),
  ).toHaveAccessibleName('Use Display P3 / sRGB as LUT input')
})
