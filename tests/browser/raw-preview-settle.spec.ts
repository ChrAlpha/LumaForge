import { Buffer } from 'node:buffer'

import { expect, test } from '@playwright/test'

import type { WebGPUProcessingPipeline } from '~/lib/webgpu/pipeline'

import { createCube } from './support/files'
import { dngFile } from './support/fixtures'
import { settledGpuFrame } from './support/frames'
import {
  chooseRaw,
  cpuCanvas,
  expectWebGPUPreview,
  gpuCanvas,
  isChromium,
  openLab,
  previewFrame,
} from './support/lab'
import { setTrace } from './support/trace'

declare global {
  interface Window {
    shaderValidation: {
      hold: boolean
      held: boolean
      release: () => void
    }
  }
}

test('the GPU frame waits for specialization and refuses a CPU fallback', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'Requires a WebGPU preview device')
  const raw = await dngFile(testInfo, 'quick-preview.dng')
  await page.addInitScript(() => {
    const gate = Promise.withResolvers<void>()
    const state = { hold: false, held: false, release: gate.resolve }
    window.shaderValidation = state
    const validate = GPUShaderModule.prototype.getCompilationInfo
    GPUShaderModule.prototype.getCompilationInfo = async function () {
      const info = await validate.call(this)
      if (state.hold && this.label === 'RAW uint16 process') {
        state.held = true
        await gate.promise
      }
      return info
    }
  })
  await openLab(page, testInfo, { surface: 'mobile' })
  await setTrace(page, { holdRawRequest: 'decodeBoundedHqFromSession' })
  await chooseRaw(page, raw)
  await expect(previewFrame(page)).toHaveAttribute(
    'data-display-source',
    'quick',
  )
  await expect(
    page.locator('[data-raw-compare-track="image"]'),
  ).toHaveAttribute('data-preview-track-ready', 'true')
  await expectWebGPUPreview(page, testInfo)
  await expect(page.locator('[data-raw-preview-handoff-preview]')).toHaveCount(
    0,
  )
  const baseline = await settledGpuFrame(page)

  await page.evaluate(() => {
    window.shaderValidation.hold = true
  })
  await page
    .locator('input[type="file"][accept=".cube"]')
    .first()
    .setInputFiles({
      name: 'darken.cube',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        [
          '# LUMAFORGE_ROLE=display-look',
          '# LUMAFORGE_INPUT_PROFILE=display-srgb',
          '# LUMAFORGE_OUTPUT_GAMUT=srgb',
          '# LUMAFORGE_OUTPUT_TRANSFER=srgb',
          '# LUMAFORGE_OUTPUT_RANGE=full',
          createCube('Darken', (value) => value * 0.4),
        ].join('\n'),
      ),
    })
  await page.waitForFunction(() => window.shaderValidation.held)

  // Race the actual drain request with a premature return. The shader stays
  // held until one of those events, irrespective of how long a capture takes.
  const probe = await gpuCanvas(page).evaluateHandle((canvas) => {
    const pipeline = window.__LUMAFORGE_PREVIEW_PIPELINES__?.get(
      canvas as HTMLCanvasElement,
    ) as
      | Pick<WebGPUProcessingPipeline, 'waitForGpu' | 'getResourceStats'>
      | undefined
    const requested = Promise.withResolvers<void>()
    if (pipeline) {
      const wait = pipeline.waitForGpu
      pipeline.waitForGpu = () => {
        pipeline.waitForGpu = wait
        const draining = wait.call(pipeline)
        requested.resolve()
        return draining
      }
    }
    return {
      requested: requested.promise,
      stats: () => pipeline!.getResourceStats(),
    }
  })
  const capture = settledGpuFrame(page)
  expect(
    await Promise.race([
      probe
        .evaluate(({ requested }) => requested)
        .then(() => 'drain requested'),
      capture.then(() => 'capture returned'),
    ]),
    'a capture must stay pending while shader validation is held',
  ).toBe('drain requested')

  const generic = await probe.evaluate(({ stats }) => stats())
  expect(generic.shaderVariant).toBe('generic')
  await page.evaluate(() => window.shaderValidation.release())
  const specialized = await capture
  const drawn = await probe.evaluate(({ stats }) => stats())
  expect(drawn.shaderVariant).toContain(':lut:')
  expect(drawn.processDraws).toBeGreaterThan(generic.processDraws)
  expect(drawn.frames?.inFlight).toBe(0)
  expect(specialized).not.toBe(baseline)
  expect(await settledGpuFrame(page)).toBe(specialized)

  await gpuCanvas(page).evaluate((canvas) => {
    const context = (canvas as HTMLCanvasElement).getContext('webgpu')!
    context.getConfiguration()!.device.destroy()
  })
  await expect(cpuCanvas(page)).toBeVisible()
  await expect(settledGpuFrame(page)).rejects.toThrow(
    'No live preview pipeline for the processed canvas',
  )
})
