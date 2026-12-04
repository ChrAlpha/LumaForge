// Derives the reference frame `/raw` draws looks on while no RAW is open:
// the quick decode of the locked `reference-frame` fixture at 600k pixels,
// with the RAW render exposure `lmfg` resolves for it, so `lmfg render
// preview --max-pixels 600000` of a session on the fixture renders the same
// picture.
//
//   node scripts/reference-frame/derive-reference-frame.mjs          writes the asset
//   node scripts/reference-frame/derive-reference-frame.mjs --check  compares it
//
// The check compares the committed asset's decoded header (which carries the
// samples' SHA-256) with a fresh derivation, not the gzip bytes, which may
// differ between zlib builds, and then has the built lmfg render the fixture
// and compares its JPEG with the committed frame's render (built with
// `pnpm cli:build`).
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { isDeepStrictEqual } from 'node:util'

import { resolveRawRenderExposure } from '@lumaforge/luma-color-runtime'
import { createLumaRawRuntimeForNode } from '@lumaforge/luma-raw-runtime/node'
import {
  decodeReferenceFrame,
  encodeReferenceFrame,
  QUICK_PREVIEW_MAX_PIXELS,
} from '@lumaforge/render-engine/preview'

import {
  fixtureCachePath,
  readFixtureLock,
  selectFixtures,
} from '../../packages/luma-raw-runtime/fixtures/scripts/fixture-registry.mjs'
import { checkLmfgRenders } from './lmfg-render-parity.mjs'

const REFERENCE_MAX_PIXELS = 600_000

const root = path.resolve(import.meta.dirname, '../..')
const fixturesDir = path.join(root, 'packages/luma-raw-runtime/fixtures')
const assetPath = path.join(
  root,
  'src/modules/raw-processor/assets/reference-frame.bin',
)

async function readFixture() {
  const lock = await readFixtureLock(path.join(fixturesDir, 'public.lock.json'))
  const [fixture, ...others] = selectFixtures(lock.fixtures, {
    purpose: 'reference-frame',
  })
  if (!fixture || others.length > 0) {
    throw new Error('The fixture lock must name one reference-frame fixture.')
  }
  const file = fixtureCachePath(fixturesDir, fixture)
  let bytes
  try {
    bytes = new Uint8Array(await readFile(file))
  } catch {
    throw new Error(
      `${file} is missing: run pnpm --filter @lumaforge/luma-raw-runtime fixtures:fetch-reference`,
    )
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== fixture.sha256) {
    throw new Error(`${file} does not have the locked SHA-256.`)
  }
  return { fixture, bytes, file }
}

async function deriveReferenceFrame() {
  const { fixture, bytes } = await readFixture()
  const runtime = await createLumaRawRuntimeForNode({
    memoryProfile: 'desktop',
  })
  await runtime.init()
  try {
    const session = await runtime.openSession({
      data: bytes,
      name: fixture.file,
      size: bytes.length,
    })
    try {
      return await encodeSessionFrame(session, fixture)
    } finally {
      session.dispose()
    }
  } finally {
    runtime.dispose()
  }
}

async function encodeSessionFrame(session, fixture) {
  const frame = await session.decodeQuick({
    maxOutputPixels: REFERENCE_MAX_PIXELS,
  })
  // As `lmfg`: a DNG baseline exposure wins; otherwise statistics of the
  // standard quick frame.
  const baselineExposure = session.probe.baselineExposure
  const exposure = resolveRawRenderExposure({
    metadata: { baselineExposure },
    image: Number.isFinite(baselineExposure)
      ? null
      : await session.decodeQuick({
          maxOutputPixels: QUICK_PREVIEW_MAX_PIXELS,
        }),
  })
  return encodeReferenceFrame({
    width: frame.width,
    height: frame.height,
    data: frame.data,
    raw_render_exposure: exposure,
    source: {
      fixture: fixture.name,
      filename: fixture.file,
      sha256: fixture.sha256,
      license: fixture.license,
      url: fixture.url,
      device: [fixture.deviceBrand, fixture.deviceModel]
        .filter(Boolean)
        .join(' '),
    },
    decode: { stage: 'quick', max_output_pixels: REFERENCE_MAX_PIXELS },
  })
}

async function decoded(bytes, label) {
  const result = await decodeReferenceFrame(bytes)
  if (result.kind !== 'frame') {
    throw new Error(`${label}: ${result.reason}: ${result.message}`)
  }
  return result.frame
}

const check = process.argv.includes('--check')
const fresh = await deriveReferenceFrame()
const { header } = await decoded(fresh, 'derived frame')
const summary = `${header.width}x${header.height}, frame ${header.frame_sha256}`
if (check) {
  const frame = await decoded(
    new Uint8Array(await readFile(assetPath)),
    path.relative(root, assetPath),
  )
  const committed = frame.header
  if (!isDeepStrictEqual(committed, header)) {
    console.error(
      `The committed reference frame differs from a fresh derivation:\n` +
        `committed ${JSON.stringify(committed)}\n` +
        `derived   ${JSON.stringify(header)}\n` +
        'Run pnpm reference-frame:derive and commit the asset.',
    )
    process.exit(1)
  }
  console.log(`Reference frame matches its derivation (${summary}).`)
  const failures = await checkLmfgRenders(frame, (await readFixture()).file)
  if (failures.length > 0) {
    console.error(
      `lmfg renders the fixture otherwise than the reference frame:\n${failures.join('\n')}`,
    )
    process.exit(1)
  }
  console.log('lmfg render preview of the fixture renders the reference frame.')
} else {
  await writeFile(assetPath, fresh)
  console.log(
    `Wrote ${path.relative(root, assetPath)} (${fresh.length} bytes, ${summary}).`,
  )
}
