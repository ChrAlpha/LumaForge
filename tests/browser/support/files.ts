import type { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Download, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { parseRenderManifest } from '../../../packages/render-engine/src/manifest/parse-render-manifest'
import { downloadButton, exportButton, isMobile } from './lab'

/** The app writes every JPEG at this quality, full resolution or HQ. */
export const EXPORT_JPEG_QUALITY_PERCENT = 92

/**
 * A .cube at the smallest size the LUT parser accepts; `map` shapes every
 * channel and leaves it unchanged by default.
 */
export function createCube(
  title: string,
  map = (value: number) => value,
  size = 17,
) {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`]
  const step = 1 / (size - 1)
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        lines.push(
          `${map(r * step).toFixed(6)} ${map(g * step).toFixed(6)} ${map(b * step).toFixed(6)}`,
        )
      }
    }
  }
  return lines.join('\n')
}

/** The file input that adds a look on the desktop rail. */
export const LOOK_FILE_INPUT = 'input[type="file"][accept=".cube,.xmp,.json"]'

interface ContractFields {
  role: string
  inputGamut: string
  inputTransfer: string
  inputRange: string
  outputGamut: string
  outputTransfer: string
  outputRange: string
}

/** A contract as a look record states it: its role and both signals. */
export function recordedContract(contract: ContractFields) {
  return {
    role: contract.role,
    input: {
      gamut: contract.inputGamut,
      transfer: contract.inputTransfer,
      range: contract.inputRange,
    },
    output: {
      gamut: contract.outputGamut,
      transfer: contract.outputTransfer,
      range: contract.outputRange,
    },
  }
}

/**
 * What the browser look library keeps of compiles: the digests of its
 * reports, the compilations the user took, and the card names claimed.
 */
export async function storedCompiles(page: Page): Promise<{
  /** Each report kept, by its digest. */
  reports: Array<{ report_sha256: string; report: unknown }>
  compilations: Array<{
    artifact_sha256: string
    report_sha256: string
    look_sha256: string
    target_id: string
    filename: string
  }>
  /** Each LUMIX card name the library claimed, with the artifact that holds it. */
  cardNames: Record<string, string>
}> {
  return page.evaluate(async () => {
    const empty = { reports: [], compilations: [], cardNames: {} }
    const databases = await indexedDB.databases()
    if (!databases.some((database) => database.name === 'lumaforge-looks'))
      return empty
    return new Promise((resolve, reject) => {
      const opening = indexedDB.open('lumaforge-looks')
      opening.onerror = () => reject(opening.error)
      opening.onsuccess = () => {
        const db = opening.result
        const transaction = db.transaction([
          'reports',
          'compilations',
          'card_names',
        ])
        const reports = transaction.objectStore('reports')
        const reportKeys = reports.getAllKeys()
        const reportValues = reports.getAll()
        const compilations = transaction.objectStore('compilations').getAll()
        const names = transaction.objectStore('card_names')
        const claimed = names.getAllKeys()
        const holders = names.getAll()
        transaction.onerror = () => reject(transaction.error)
        transaction.oncomplete = () => {
          db.close()
          resolve({
            reports: reportKeys.result.map((key, index) => ({
              report_sha256: String(key),
              report: (reportValues.result[index] as { report: unknown })
                .report,
            })),
            compilations: compilations.result,
            cardNames: Object.fromEntries(
              claimed.result.map((name, index) => [
                String(name),
                String(holders.result[index]),
              ]),
            ),
          })
        }
      }
    })
  })
}

/**
 * The contracts of the looks the browser library keeps, read without
 * creating the database when the page has not.
 */
export async function storedLookContracts(page: Page): Promise<unknown[]> {
  return page.evaluate(async () => {
    const databases = await indexedDB.databases()
    if (!databases.some((database) => database.name === 'lumaforge-looks'))
      return []
    return new Promise<unknown[]>((resolve, reject) => {
      const opening = indexedDB.open('lumaforge-looks')
      opening.onerror = () => reject(opening.error)
      opening.onsuccess = () => {
        const db = opening.result
        const request = db.transaction('looks').objectStore('looks').getAll()
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          db.close()
          resolve(
            (
              request.result as Array<{
                record: { identity: { contract: unknown } }
              }>
            ).map((stored) => stored.record.identity.contract),
          )
        }
      }
    })
  })
}

/**
 * The one look the library keeps for this local Display P3 CUBE, once the
 * Keep that stores it has landed: the library writes it after the worker
 * answers.
 */
export async function expectStoredP3Contract(
  page: Page,
  role: 'display-look' | 'combined-look-output',
  outputGamut: 'display-p3' | 'srgb-rec709',
  outputTransfer: 'srgb' | 'linear' | 'gamma24',
) {
  await expect
    .poll(() => storedLookContracts(page))
    .toEqual([
      recordedContract({
        role,
        inputGamut: 'display-p3',
        inputTransfer: 'srgb',
        inputRange: 'full',
        outputGamut,
        outputTransfer,
        outputRange: 'full',
      }),
    ])
}

/** Libjpeg's baseline luminance table, in natural order. */
const LIBJPEG_LUMINANCE_TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16,
  24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109,
  103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
]
/** Zigzag position -> natural index, the order DQT stores a table in. */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40,
  48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29,
  22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54,
  47, 55, 62, 63,
]

/** The libjpeg quality whose scaled luminance table this one is, if any. */
function libjpegQuality(table: number[]) {
  for (let quality = 1; quality <= 100; quality += 1) {
    const scale = quality < 50 ? 5000 / quality : 200 - quality * 2
    const matches = ZIGZAG.every((natural, position) => {
      const expected = Math.min(
        255,
        Math.max(
          1,
          Math.floor((LIBJPEG_LUMINANCE_TABLE[natural]! * scale + 50) / 100),
        ),
      )
      return table[position] === expected
    })
    if (matches) return quality
  }
  return null
}

/** Frame size and luminance quantization read from the JPEG's markers. */
function readJpegFacts(bytes: Buffer) {
  expect(bytes.readUInt16BE(0), 'a JPEG starts with SOI').toBe(0xFFD8)
  let offset = 2
  let width = 0
  let height = 0
  let luminance: number[] | null = null
  while (offset + 4 <= bytes.length) {
    expect(bytes[offset], `JPEG marker at ${offset}`).toBe(0xFF)
    const marker = bytes[offset + 1]!
    const length = bytes.readUInt16BE(offset + 2)
    if (marker === 0xDB) {
      let table = offset + 4
      while (table < offset + 2 + length) {
        const precision = bytes[table]! >> 4
        const id = bytes[table]! & 0x0F
        const values: number[] = []
        for (let index = 0; index < 64; index += 1) {
          values.push(
            precision
              ? bytes.readUInt16BE(table + 1 + index * 2)
              : bytes[table + 1 + index]!,
          )
        }
        if (id === 0) luminance = values
        table += 1 + 64 * (precision ? 2 : 1)
      }
    }
    if (marker >= 0xC0 && marker <= 0xC2) {
      height = bytes.readUInt16BE(offset + 5)
      width = bytes.readUInt16BE(offset + 7)
    }
    if (marker === 0xDA) break
    offset += 2 + length
  }
  expect(width, 'the JPEG has a frame header').toBeGreaterThan(0)
  return {
    width,
    height,
    quality: luminance ? libjpegQuality(luminance) : null,
  }
}

export type JpegFile = {
  name: string
  path: string
  bytes: Buffer
  sha256: string
  width: number
  height: number
  quality: number | null
}

export function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readJpegDownload(download: Download): Promise<JpegFile> {
  const path = await download.path()
  expect(path, 'the download lands on disk').toBeTruthy()
  const bytes = await readFile(path!)
  return {
    name: download.suggestedFilename(),
    path: path!,
    bytes,
    sha256: sha256(bytes),
    ...readJpegFacts(bytes),
  }
}

/** Downloads the current result's JPEG from the export surface. */
export async function downloadJpeg(page: Page) {
  await expect(downloadButton(page)).toBeEnabled({ timeout: 240_000 })
  const downloading = page.waitForEvent('download')
  await downloadButton(page).click()
  return readJpegDownload(await downloading)
}

/**
 * Downloads the current result's render manifest from the export surface:
 * its hash verifies over the whole file and it records an export.
 */
export async function downloadManifest(page: Page) {
  // Mobile names the action in full; the desktop result row says Manifest.
  const button = exportButton(
    page,
    isMobile(page) ? 'Download render manifest (JSON)' : 'Manifest',
  )
  await expect(button).toBeEnabled({ timeout: 180_000 })
  const downloading = page.waitForEvent('download')
  await button.click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/\.manifest\.json$/)
  const path = (await download.path())!
  const text = await readFile(path, 'utf8')
  const parsed = parseRenderManifest(JSON.parse(text))
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  const { manifest } = parsed
  expect(manifest.kind).toBe('export')
  return { manifest, path, sha256: sha256(text) }
}
