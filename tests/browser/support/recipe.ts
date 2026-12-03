import { readFile } from 'node:fs/promises'

import type { Download, Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

// What the recipe specs share: the photo a pick lands on, the looks the
// library keeps, and an exported recipe read as `lmfg look ingest` reads it.

type LookCompiler = typeof import('../../../packages/look-compiler/src/index')

/** The compiler as `pnpm cli:build:deps` builds it for `lmfg`. */
async function builtCompiler(): Promise<LookCompiler> {
  return import(
    new URL('../../../packages/look-compiler/dist/index.js', import.meta.url)
      .href
  )
}

async function downloaded(download: Download) {
  return {
    name: download.suggestedFilename(),
    bytes: new Uint8Array(await readFile((await download.path())!)),
  }
}

/** The `look_sha256` of every look the library keeps. */
export async function storedLooks(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const opening = indexedDB.open('lumaforge-looks')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const request = db
            .transaction('looks')
            .objectStore('looks')
            .getAllKeys()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            resolve(request.result.map(String))
          }
        }
      }),
  )
}

/** Click the middle of the photo the stage draws. */
export async function clickPhoto(page: Page) {
  const surface = page.locator('[data-raw-pick-surface]:visible').first()
  const box = (await surface.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** The look the page's exported source and contract file resolve to in Node. */
export async function exportedLookSha(page: Page, card: Locator) {
  const downloads: Download[] = []
  const collect = (download: Download) => void downloads.push(download)
  page.on('download', collect)
  await card.locator('[data-raw-look-action="export"]').click()
  await expect.poll(() => downloads.length).toBe(2)
  page.off('download', collect)
  const files = await Promise.all(downloads.map(downloaded))
  const source = files.find((file) => !file.name.endsWith('.contract.json'))!
  const contract = files.find((file) => file.name.endsWith('.contract.json'))!
  const {
    ContractFileSchema,
    contractFileSelection,
    parseLookSource,
    resolveLookSource,
  } = await builtCompiler()
  const { createHash } = await import('node:crypto')
  const parsed = await parseLookSource(
    {
      filename: source.name,
      sha256: createHash('sha256').update(source.bytes).digest('hex'),
      bytes: source.bytes,
    },
    'recipe',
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
  return {
    lookSha256: resolved.value.record.look_sha256,
    document: JSON.parse(new TextDecoder().decode(source.bytes)) as {
      title: string
      control_points: Array<{ source: number[]; target: number[] }>
    },
  }
}
