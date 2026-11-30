import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

import { expect, test } from '@playwright/test'

import type { WebGPUProcessingPipeline } from '~/lib/webgpu/pipeline'

import { createCube } from './support/files'
import { dngFile } from './support/fixtures'
import { settledGpuFrame, settledGpuScreenshot } from './support/frames'
import {
  chooseRaw,
  cpuCanvas,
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

test('the GPU frame waits for specialization, reports a failed drain and refuses a CPU fallback', async ({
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

  // Every drain of the processed pipeline is counted, and one can be held
  // for the test to fail. A capture must follow settled drains, not requests.
  const probe = await gpuCanvas(page).evaluateHandle((canvas) => {
    const pipeline = window.__LUMAFORGE_PREVIEW_PIPELINES__!.get(
      canvas as HTMLCanvasElement,
    ) as Pick<WebGPUProcessingPipeline, 'waitForGpu' | 'getResourceStats'>
    const firstRequest = Promise.withResolvers<void>()
    const drains = {
      requested: 0,
      settled: 0,
      holdNext: false,
      rejectHeld: (_message: string) => {},
    }
    const wait = pipeline.waitForGpu
    pipeline.waitForGpu = () => {
      drains.requested++
      firstRequest.resolve()
      let draining: Promise<void>
      if (drains.holdNext) {
        drains.holdNext = false
        draining = new Promise((_resolve, reject) => {
          drains.rejectHeld = (message) => reject(new Error(message))
        })
      } else {
        draining = wait.call(pipeline)
      }
      return draining.finally(() => {
        drains.settled++
      })
    }
    return {
      drains,
      firstRequest: firstRequest.promise,
      stats: () => pipeline.getResourceStats(),
    }
  })
  let captures = 0
  const afterDrain = async () => {
    const { requested, settled } = await probe.evaluate(({ drains }) => ({
      requested: drains.requested,
      settled: drains.settled,
    }))
    expect(requested, 'a capture follows a drain').toBeGreaterThan(0)
    expect(settled, 'every requested drain settled before the capture').toBe(
      requested,
    )
    captures++
    return gpuCanvas(page).screenshot({ animations: 'disabled' })
  }

  // The shader stays held until the drain is requested or the capture
  // returns, however long a capture takes.
  const capture = settledGpuScreenshot(page, afterDrain)
  expect(
    await Promise.race([
      probe
        .evaluate(({ firstRequest }) => firstRequest)
        .then(() => 'drain requested'),
      capture.then(() => 'capture returned'),
    ]),
    'a capture must stay pending while shader validation is held',
  ).toBe('drain requested')
  expect(captures, 'nothing is captured while the drain is pending').toBe(0)

  const generic = await probe.evaluate(({ stats }) => stats())
  expect(generic.shaderVariant).toBe('generic')
  await page.evaluate(() => window.shaderValidation.release())
  const specialized = createHash('sha256')
    .update(await capture)
    .digest('hex')
  const drawn = await probe.evaluate(({ stats }) => stats())
  expect(drawn.shaderVariant).toContain(':lut:')
  expect(drawn.processDraws).toBeGreaterThan(generic.processDraws)
  expect(drawn.frames?.inFlight).toBe(0)
  expect(specialized).not.toBe(baseline)
  expect(await settledGpuFrame(page)).toBe(specialized)

  // A drain that fails reaches the caller with its own error, and nothing
  // is captured, so a probe that only starts its drain cannot pass.
  captures = 0
  await probe.evaluate(({ drains }) => {
    drains.holdNext = true
  })
  const failing = settledGpuScreenshot(page, afterDrain).then(
    () => null,
    (error: Error) => error,
  )
  await expect
    .poll(() => probe.evaluate(({ drains }) => drains.holdNext))
    .toBe(false)
  await probe.evaluate(({ drains }) => drains.rejectHeld('held drain failed'))
  expect((await failing)?.message).toContain('held drain failed')
  expect(captures).toBe(0)

  await gpuCanvas(page).evaluate((canvas) => {
    const context = (canvas as HTMLCanvasElement).getContext('webgpu')!
    context.getConfiguration()!.device.destroy()
  })
  await expect(cpuCanvas(page)).toBeVisible()
  await expect(settledGpuFrame(page)).rejects.toThrow(
    'No live preview pipeline for the processed canvas',
  )
})
