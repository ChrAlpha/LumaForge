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
  lens,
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
    readinessHold: { held: boolean; release: () => void }
    splitHold: {
      originalDrains: number
      processedHeld: boolean
      releaseOriginal: () => void
      releaseProcessed: () => void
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
  const capture = settledGpuScreenshot(page, { screenshot: afterDrain })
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
  const failing = settledGpuScreenshot(page, { screenshot: afterDrain }).then(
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

test('a GPU capture shows only what it drained: the embedded handoff and a split turning dual-GPU', async ({
  page,
}, testInfo) => {
  test.skip(!isChromium(testInfo), 'Requires a WebGPU preview device')
  const raw = await dngFile(testInfo, 'drained-composition.dng')
  await openLab(page, testInfo, { surface: 'mobile' })
  await setTrace(page, { holdRawRequest: 'decodeBoundedHqFromSession' })
  // The app's first-frame readiness answer is kept after its GPU work has
  // drained, so the embedded handoff stays over a drawn, registered canvas.
  await page.evaluate(() => {
    const registry = window.__LUMAFORGE_PREVIEW_PIPELINES__!
    const answer = Promise.withResolvers<void>()
    const hold = { held: false, release: answer.resolve }
    window.readinessHold = hold
    const set = registry.set
    registry.set = function (canvas, pipeline) {
      if (canvas.matches('canvas.raw-preview-canvas')) {
        registry.set = set
        const wait = pipeline.waitForGpu
        pipeline.waitForGpu = async function () {
          pipeline.waitForGpu = wait
          await wait.call(this)
          hold.held = true
          await answer.promise
        }
      }
      return set.call(this, canvas, pipeline)
    }
  })
  await chooseRaw(page, raw)
  await page.waitForFunction(() => window.readinessHold.held)
  const handoff = page.locator('[data-raw-preview-handoff-preview]')
  await expect(handoff).toBeVisible()

  let coveredCaptures = 0
  const visible = settledGpuScreenshot(page, {
    screenshot: async () => {
      if (await handoff.count()) coveredCaptures++
      return gpuCanvas(page).screenshot({ animations: 'disabled' })
    },
  })
  // Several of the probe's settle intervals pass while the cover stays up.
  expect(
    await Promise.race([
      visible.then(() => 'returned'),
      page.waitForTimeout(3_000).then(() => 'waiting'),
    ]),
    'a visible-photo capture waits while the camera JPEG covers the canvas',
  ).toBe('waiting')
  await page.evaluate(() => window.readinessHold.release())
  await expect(handoff).toHaveCount(0)
  const shown = await visible
  expect(coveredCaptures, 'nothing is captured under the cover').toBe(0)
  expect(shown.equals(await settledGpuScreenshot(page))).toBe(true)

  // The split turns dual-GPU while the probe drains only the processed
  // layer. That attempt composites an undrained original and must not count.
  const original = page.locator('canvas.raw-preview-original-gpu-canvas')
  const mode = page.locator('[data-compare-mode]')
  await expect(original).toHaveCount(0)
  await page.evaluate(() => {
    const registry = window.__LUMAFORGE_PREVIEW_PIPELINES__!
    const originalAnswer = Promise.withResolvers<void>()
    const processedDrain = Promise.withResolvers<void>()
    const hold = {
      originalDrains: 0,
      processedHeld: false,
      releaseOriginal: originalAnswer.resolve,
      releaseProcessed: processedDrain.resolve,
    }
    window.splitHold = hold
    const set = registry.set
    registry.set = function (canvas, pipeline) {
      if (canvas.matches('canvas.raw-preview-original-gpu-canvas')) {
        registry.set = set
        const wait = pipeline.waitForGpu
        pipeline.waitForGpu = async function () {
          hold.originalDrains++
          await wait.call(this)
          await originalAnswer.promise
        }
      }
      return set.call(this, canvas, pipeline)
    }
    const processed = registry.get(
      document.querySelector<HTMLCanvasElement>('canvas.raw-preview-canvas')!,
    )!
    const wait = processed.waitForGpu
    processed.waitForGpu = async function () {
      processed.waitForGpu = wait
      hold.processedHeld = true
      await wait.call(this)
      await processedDrain.promise
    }
  })
  await lens(page).hover()
  await lens(page).click()
  await expect(original).toHaveCount(1)
  // The app's own readiness drain of the original, held after its draw.
  await page.waitForFunction(() => window.splitHold.originalDrains === 1)
  await expect(mode).not.toHaveAttribute('data-compare-mode', 'dual-gpu')

  const captures: Array<{ dual: boolean; originalDrains: number }> = []
  const stage = () => previewFrame(page).screenshot({ animations: 'disabled' })
  const composited = settledGpuScreenshot(page, {
    screenshot: async () => {
      captures.push(
        await mode.evaluate((element) => ({
          dual: element.getAttribute('data-compare-mode') === 'dual-gpu',
          originalDrains: window.splitHold.originalDrains,
        })),
      )
      return stage()
    },
  })
  await page.waitForFunction(() => window.splitHold.processedHeld)
  await page.evaluate(() => window.splitHold.releaseOriginal())
  await expect(mode).toHaveAttribute('data-compare-mode', 'dual-gpu')
  await page.evaluate(() => window.splitHold.releaseProcessed())
  const split = await composited
  // The first capture saw the split composited with only the app's drain of
  // the original; the two that settled followed the probe's own drains.
  expect(captures[0]).toEqual({ dual: true, originalDrains: 1 })
  expect(
    captures.filter(({ dual, originalDrains }) => dual && originalDrains > 1)
      .length,
  ).toBeGreaterThanOrEqual(2)
  expect(
    split.equals(await settledGpuScreenshot(page, { screenshot: stage })),
  ).toBe(true)
})
