// Derives what the landing shows of its look, Ember Split: the look's recipe
// document, the reference frame `/raw` draws looks on rendered without the
// look and with it at full strength, and the facts the page states (the
// look's identity and contract, and for each compile target its verdict,
// statistics, shortfalls, delivered filename and whether verification
// reproduces its report). The page imports these files and types none of
// their values by hand.
//
//   node scripts/landing/derive-landing-renders.mjs          writes the assets
//   node scripts/landing/derive-landing-renders.mjs --check  compares them
//
// It runs the built packages (`pnpm cli:build:deps`) and the prebuilt JPEG
// runtime (`pnpm native:prepare`). The check derives every file again and
// compares bytes: the renders are the authoritative TS executor's pixels
// through the one JPEG encoder build, so equal inputs give equal files.
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

import {
  formatLUTSignalLabel,
  NEUTRAL_USER_COLOR_INTENT,
  resolveLookRenditions,
  writeRecipeDocument,
} from '@lumaforge/luma-color-runtime'
import { createLumaJpegRuntimeForNode } from '@lumaforge/luma-jpeg-runtime/node'
import {
  decodeReferenceFrame,
  encodePreviewFrameToJpeg,
  renderCpuPreviewFrame,
  resolvePreviewColorPlan,
} from '@lumaforge/render-engine/preview'

const root = path.resolve(import.meta.dirname, '../..')
const assetsDir = path.join(root, 'src/modules/landing/assets')
const frameFile = path.join(
  root,
  'src/modules/raw-processor/assets/reference-frame.bin',
)

const RECIPE_FILENAME = 'ember-split.json'
const RENDER_FILES = {
  without: 'reference-without.jpg',
  with: 'reference-with.jpg',
}
const FACTS_FILENAME = 'landing-renders.json'
/** The renders' JPEG quality. */
const JPEG_QUALITY = 0.92

/**
 * The landing look: cool blue shadows and clouds, warm ember highlights,
 * slightly lifted blacks. A recipe, so it needs no third-party licence.
 */
const RECIPE = {
  title: 'Ember Split',
  size: 33,
  params: {
    controlPoints: [
      { source: [0.22, 0.24, 0.3], target: [0.16, 0.24, 0.34] },
      { source: [0.4, 0.42, 0.48], target: [0.33, 0.43, 0.53] },
      { source: [0.7, 0.46, 0.3], target: [0.86, 0.5, 0.23] },
      { source: [0.08, 0.08, 0.09], target: [0.1, 0.09, 0.075] },
    ],
  },
}

/** A statistic as the look page shows it. */
function shown(value) {
  return Number(value.toFixed(2))
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function lookCompiler() {
  // The built compiler, by URL: a native Windows path is not an import specifier.
  return import(
    new URL('../../packages/look-compiler/dist/index.js', import.meta.url).href
  )
}

async function ingestRecipe(compiler, bytes) {
  const parsed = await compiler.parseLookSource(
    { filename: RECIPE_FILENAME, sha256: sha256(bytes), bytes },
    'recipe',
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const resolved = compiler.resolveLookSource(parsed.value)
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  return resolved.value
}

async function compileTarget(compiler, look, record, id) {
  const target = compiler.compileTargetById(id)
  const compiled = await compiler.compileLook(look, target, {
    title: record.title,
    intensity: 1,
    acceptApproximate: true,
  })
  if (!compiled.artifact || !compiled.report)
    throw new Error(`${id} refused the landing look.`)
  const { report, artifact } = compiled
  const verified = await compiler.verifyArtifact(look, artifact.bytes, {
    report,
  })
  const { delivery } = target
  return {
    id,
    filename:
      delivery.kind === 'card-root'
        ? delivery.cardFilename(record.title, artifact.sha256)
        : delivery.filename(record.title, record.look_sha256),
    verdict: report.verdict,
    p50: shown(report.pipeline.overall.p50),
    p95: shown(report.pipeline.overall.p95),
    model: report.pipeline.model.validation,
    // As the look page says it: what kept an approximate file from close.
    shortfalls:
      report.verdict === 'approximate'
        ? compiler.fidelityShortfalls(report).map(({ gate, value, limit }) => ({
            gate,
            value: shown(value),
            limit: shown(limit),
          }))
        : [],
    reproduction: verified.comparison.status,
  }
}

async function renderFrame(jpeg, frame, look) {
  const { header, data } = frame
  const { graph } = resolvePreviewColorPlan({
    intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity: look ? 1 : 0 },
    look,
    rawRenderExposure: header.raw_render_exposure,
  })
  const rgba = renderCpuPreviewFrame({
    data,
    width: header.width,
    height: header.height,
    graph,
  })
  return new Uint8Array(
    await encodePreviewFrameToJpeg((options) => jpeg.createEncoder(options), {
      rgba,
      width: header.width,
      height: header.height,
      quality: JPEG_QUALITY,
    }),
  )
}

async function derive() {
  const compiler = await lookCompiler()
  const recipeText = writeRecipeDocument(RECIPE)
  const recipeBytes = new TextEncoder().encode(recipeText)
  const { look, record } = await ingestRecipe(compiler, recipeBytes)

  const decoded = await decodeReferenceFrame(
    new Uint8Array(await readFile(frameFile)),
  )
  if (decoded.kind !== 'frame') throw new Error(decoded.message)
  const { frame } = decoded
  const jpeg = await createLumaJpegRuntimeForNode()
  const renders = {
    without: await renderFrame(jpeg, frame, null),
    with: await renderFrame(jpeg, frame, look),
  }

  const { contract } = record.identity
  const facts = {
    look: {
      title: record.title,
      lookSha256: record.look_sha256,
      source: {
        filename: RECIPE_FILENAME,
        format: record.provenance.source.format,
        sha256: record.provenance.source.sha256,
      },
      input: formatLUTSignalLabel(
        contract.input.gamut,
        contract.input.transfer,
      ),
      output: formatLUTSignalLabel(
        contract.output.gamut,
        contract.output.transfer,
      ),
      hdrRendition: resolveLookRenditions(look).hdr !== 'none',
      controlPoints: RECIPE.params.controlPoints,
    },
    frame: {
      width: frame.header.width,
      height: frame.header.height,
      device: frame.header.source.device,
      url: frame.header.source.url,
    },
    renders: { ...RENDER_FILES, intensity: 1 },
    targets: [
      await compileTarget(compiler, look, record, 'panasonic-lumix-cube'),
      await compileTarget(compiler, look, record, 'adobe-rgbtable-xmp'),
    ],
  }

  return new Map([
    [RECIPE_FILENAME, recipeBytes],
    [RENDER_FILES.without, renders.without],
    [RENDER_FILES.with, renders.with],
    [
      FACTS_FILENAME,
      new TextEncoder().encode(`${JSON.stringify(facts, null, 2)}\n`),
    ],
  ])
}

async function readCommitted(name) {
  try {
    return new Uint8Array(await readFile(path.join(assetsDir, name)))
  } catch {
    return null
  }
}

const files = await derive()
if (process.argv.includes('--check')) {
  const stale = []
  for (const [name, bytes] of files) {
    const committed = await readCommitted(name)
    if (!committed || Buffer.compare(committed, bytes) !== 0) stale.push(name)
  }
  if (stale.length > 0) {
    console.error(
      `The landing renders differ from a fresh derivation: ${stale.join(', ')}. Run pnpm landing:derive.`,
    )
    process.exit(1)
  }
  console.log('The landing renders match a fresh derivation.')
} else {
  for (const [name, bytes] of files)
    await writeFile(path.join(assetsDir, name), bytes)
  console.log(`Wrote ${[...files.keys()].join(', ')} to ${assetsDir}.`)
}
