import type { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { cpuCanvas, gpuCanvas } from './lab'
import { cpuTraceIdle, readTrace } from './trace'

export type CanvasDigest = {
  width: number
  height: number
  boxWidth: number
  boxHeight: number
  hash: string
  meanLight: number
  colors: number
}

/** A 2D canvas's pixels: their hash, mean light and sampled colours. */
export async function readCanvas(canvas: Locator): Promise<CanvasDigest> {
  return canvas.evaluate(async (element) => {
    const target = element as HTMLCanvasElement
    const { width, height } = target
    const pixels = target
      .getContext('2d')!
      .getImageData(0, 0, width, height).data
    const digest = await crypto.subtle.digest('SHA-256', pixels)
    let light = 0
    let samples = 0
    const colors = new Set<number>()
    for (let offset = 0; offset < pixels.length; offset += 64) {
      // The letterbox around the fitted photo stays transparent.
      if (pixels[offset + 3] === 0) continue
      light += (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3
      colors.add(
        (pixels[offset] << 16) | (pixels[offset + 1] << 8) | pixels[offset + 2],
      )
      samples++
    }
    return {
      width,
      height,
      boxWidth: target.clientWidth,
      boxHeight: target.clientHeight,
      hash: Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
      meanLight: samples ? light / samples : 0,
      colors: colors.size,
    }
  })
}

/**
 * The CPU canvas once the worker has answered its last render and the canvas
 * has stopped changing (a resize redraw lands after its box settles). Needs
 * the page trace.
 */
export async function settledCpuFrame(page: Page) {
  await expect(cpuCanvas(page)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('cpu-preview-spinner')).toHaveCount(0, {
    timeout: 60_000,
  })
  await expect
    .poll(async () => cpuTraceIdle(await readTrace(page)), { timeout: 60_000 })
    .toBe(true)
  let previous = await readCanvas(cpuCanvas(page))
  await expect
    .poll(
      async () => {
        const next = await readCanvas(cpuCanvas(page))
        const settled = next.hash === previous.hash
        previous = next
        return settled
      },
      { intervals: [300], timeout: 15_000 },
    )
    .toBe(true)
  expect(previous.colors, 'the canvas shows the photograph').toBeGreaterThan(
    1000,
  )
  return previous
}

/** Waits for the CPU canvas to settle on a frame other than `from`. */
export async function nextCpuFrame(page: Page, from: CanvasDigest) {
  await expect
    .poll(async () => (await readCanvas(cpuCanvas(page))).hash, {
      timeout: 60_000,
    })
    .not.toBe(from.hash)
  return settledCpuFrame(page)
}

/** The app's covers: the camera JPEG shown over the processed canvas. */
const PHOTO_COVERS =
  '[data-raw-preview-handoff-preview], img.raw-preview-embedded'

export type GpuScreenshotOptions = {
  /** Takes the PNG; by default, the processed canvas as composited. */
  screenshot?: () => Promise<Buffer>
  /** Whether a dual-GPU split's original layer is part of the capture. */
  includeOriginal?: boolean
  /**
   * The screenshot style hides the app's covers to measure the GPU layers
   * beneath them. Otherwise the capture waits until no cover is shown.
   */
  underlay?: boolean
}

/**
 * Waits until the processed canvas has a published pipeline and, for a
 * visible-photo capture, until no cover hides it. A pipeline still
 * initializing or a stage that has not mounted its canvas is waited for; a
 * stage that shows the CPU preview instead is refused at once.
 */
async function gpuPhotoShown(page: Page, underlay: boolean) {
  const state = async () => {
    const gpu = await page.evaluate(
      ({ covers, underlay }) => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          'canvas.raw-preview-canvas',
        )
        if (!canvas) return null
        if (!window.__LUMAFORGE_PREVIEW_PIPELINES__?.has(canvas))
          return 'initializing'
        return !underlay && document.querySelector(covers) ? 'covered' : 'shown'
      },
      { covers: PHOTO_COVERS, underlay },
    )
    return gpu ?? ((await cpuCanvas(page).count()) ? 'cpu' : 'mounting')
  }
  let reached = ''
  await expect
    .poll(async () => (reached = await state()), { timeout: 60_000 })
    .toMatch(/^(shown|cpu)$/)
  if (reached === 'cpu')
    throw new Error(
      'No live preview pipeline for the processed canvas: the stage shows the CPU preview',
    )
}

/**
 * One capture attempt. It reads what the stage composites (the processed
 * canvas, a dual-GPU original and any cover), drains those pipelines, takes
 * the screenshot and keeps it only if the composition is still the one it
 * drained. A covered visible-photo attempt is skipped.
 */
async function captureDrained(
  page: Page,
  screenshot: () => Promise<Buffer>,
  includeOriginal: boolean,
  underlay: boolean,
): Promise<Buffer | null> {
  const unchanged = await page.evaluateHandle(
    async ({ covers, includeOriginal, underlay }) => {
      const compose = () => {
        const processed = document.querySelector<HTMLCanvasElement>(
          'canvas.raw-preview-canvas',
        )
        const dual =
          includeOriginal &&
          !!processed?.closest('[data-compare-mode="dual-gpu"]')
        const original = dual
          ? (processed!
              .closest('[data-raw-preview-surface]')
              ?.querySelector<HTMLCanvasElement>(
                'canvas.raw-preview-original-gpu-canvas',
              ) ?? null)
          : null
        const covered = !underlay && !!document.querySelector(covers)
        return { processed, dual, original, covered }
      }
      const drawn = compose()
      if (drawn.covered) return null
      const registry = window.__LUMAFORGE_PREVIEW_PIPELINES__
      const processed = drawn.processed && registry?.get(drawn.processed)
      if (!processed)
        throw new Error('No live preview pipeline for the processed canvas')
      const pipelines = [processed]
      if (drawn.dual) {
        const original = drawn.original && registry?.get(drawn.original)
        if (!original)
          throw new Error('No live preview pipeline for the original canvas')
        pipelines.push(original)
      }
      await Promise.all(pipelines.map((pipeline) => pipeline.waitForGpu()))
      return () => {
        const now = compose()
        return (
          now.processed === drawn.processed &&
          now.dual === drawn.dual &&
          now.original === drawn.original &&
          now.covered === drawn.covered
        )
      }
    },
    { covers: PHOTO_COVERS, includeOriginal, underlay },
  )
  try {
    if (await unchanged.evaluate((check) => check === null)) return null
    const png = await screenshot()
    return (await unchanged.evaluate((check) => check!())) ? png : null
  } finally {
    await unchanged.dispose()
  }
}

/**
 * The GPU photo once two drained captures in a row agree. A presented WebGPU
 * canvas has no script-readable drawing buffer, so each capture is a
 * compositor screenshot taken after the pipelines it shows have drained.
 */
export async function settledGpuScreenshot(
  page: Page,
  {
    screenshot = () => gpuCanvas(page).screenshot({ animations: 'disabled' }),
    includeOriginal = true,
    underlay = false,
  }: GpuScreenshotOptions = {},
) {
  await gpuPhotoShown(page, underlay)
  const capture = () =>
    captureDrained(page, screenshot, includeOriginal, underlay)
  let previous = await capture()
  await expect
    .poll(
      async () => {
        const next = await capture()
        const settled = !!next && !!previous && next.equals(previous)
        previous = next
        return settled
      },
      { intervals: [400], timeout: 30_000 },
    )
    .toBe(true)
  return previous!
}

export async function settledGpuFrame(page: Page) {
  return createHash('sha256')
    .update(await settledGpuScreenshot(page))
    .digest('hex')
}

/** The hash of the settled photo on the project's own preview executor. */
export async function settledFrameHash(page: Page, gpu: boolean) {
  return gpu ? settledGpuFrame(page) : (await settledCpuFrame(page)).hash
}
