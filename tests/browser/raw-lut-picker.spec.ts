import { Buffer } from 'node:buffer'

import type { Page, TestInfo } from '@playwright/test'
import { expect, test } from '@playwright/test'

import { createCube, expectStoredP3Contract } from './support/files'
import { gateRawFixture, PUBLIC_DNG } from './support/fixtures'
import {
  exportSurface,
  isChromium,
  loadRaw,
  openLab,
  openTool,
} from './support/lab'

async function importCube(page: Page, info: TestInfo, source: string) {
  const desktop = isChromium(info)
  const raw = gateRawFixture(info, PUBLIC_DNG)
  await openLab(page, info, { surface: desktop ? 'desktop' : 'mobile' })
  await loadRaw(page, raw)
  await page
    .locator(
      desktop
        ? 'input[type="file"][accept=".cube"]'
        : '[data-mobile-lut-import-input]',
    )
    .first()
    .setInputFiles({
      name: 'QuuxZaf.cube',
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

async function capture(page: Page, info: TestInfo, name: string) {
  await expect(
    page.locator('[data-sonner-toast][data-visible="true"]'),
  ).toHaveCount(0, { timeout: 30_000 })
  await page.screenshot({ path: info.outputPath(name), animations: 'disabled' })
}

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
  const records = await page.evaluate(() =>
    Object.values(
      JSON.parse(localStorage.getItem('lumaforge.lutProfileSelections.v1')!),
    ),
  )
  expect(records).toEqual([
    {
      inputProfile: 'panasonic-vgamut-vlog',
      role: 'scene-creative',
      inputGamut: 'v-gamut',
      inputTransfer: 'v-log',
      inputRange: 'full',
      outputGamut: 'aces-ap1',
      outputTransfer: 'acescc',
      outputRange: 'full',
    },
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
  await expectStoredP3Contract(page, 'display-look', 'srgb-rec709', 'linear')
  await change.click()
  await expect(
    input.getByRole('button', { pressed: true }),
  ).toHaveAccessibleName('Use Display P3 / sRGB as LUT input')
})
