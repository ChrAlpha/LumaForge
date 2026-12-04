// `lmfg render preview --max-pixels 600000` of the reference fixture renders
// the picture `/raw` draws from the committed reference frame: the built
// lmfg's JPEG and the committed frame rendered through the same graph and
// encoded at the same quality are the same bytes, without a look and with
// one at the page's default strength.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { NEUTRAL_USER_COLOR_INTENT } from '@lumaforge/luma-color-runtime'
import { createLumaJpegRuntimeForNode } from '@lumaforge/luma-jpeg-runtime/node'
import {
  encodePreviewFrameToJpeg,
  renderCpuPreviewFrame,
  resolvePreviewColorPlan,
} from '@lumaforge/render-engine/preview'

const root = path.resolve(import.meta.dirname, '../..')
const lmfgBin = path.join(root, 'packages/lmfg-cli/bin/lmfg.mjs')
const QUALITY = 85
/** The page's default look strength (Standard). */
const STANDARD = 0.7

/** A display look that moves every channel: a mild S-curve on sRGB. */
function referenceCube() {
  const size = 17
  const curve = (v) => v * v * (3 - 2 * v) * 0.8 + v * 0.2
  const lines = ['TITLE "Reference Parity"', `LUT_3D_SIZE ${size}`]
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        lines.push(
          [r, g, b].map((x) => curve(x / (size - 1)).toFixed(6)).join(' '),
        )
  return `${lines.join('\n')}\n`
}

async function referenceLook(bytes) {
  // The built compiler, by URL: a native Windows path is not an import specifier.
  const compiler = await import(
    new URL('../../packages/look-compiler/dist/index.js', import.meta.url).href
  )
  const parsed = await compiler.parseLookSource(
    {
      filename: 'reference-parity.cube',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes,
    },
    'cube',
  )
  if (!parsed.ok) throw new Error(parsed.refusal.message)
  const contract = { role: 'display-look', input_profile: 'display-srgb' }
  const resolved = compiler.resolveLookSource(parsed.value, {
    contract: compiler.contractFileSelection(
      compiler.ContractFileSchema.parse(contract),
    ),
  })
  if (!resolved.ok) throw new Error(resolved.refusal.message)
  return { look: resolved.value.look, contract }
}

async function lmfg(workspace, args) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [lmfgBin, '--workspace', workspace, '--quiet', ...args],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  const envelope = JSON.parse(stdout)
  if (!envelope.ok)
    throw new Error(`lmfg ${args.slice(0, 2).join(' ')}: ${stdout}`)
  return envelope.result
}

/**
 * @param {{ header: { width: number, height: number, raw_render_exposure: unknown }, data: Uint16Array }} frame
 * @param {string} fixturePath
 */
export async function checkLmfgRenders(frame, fixturePath) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'lf-reference-lmfg-'))
  const jpeg = await createLumaJpegRuntimeForNode()
  try {
    const cube = new TextEncoder().encode(referenceCube())
    const cubePath = path.join(workspace, 'reference-parity.cube')
    await writeFile(cubePath, cube)
    const { look, contract } = await referenceLook(cube)
    const session = await lmfg(workspace, [
      'session',
      'init',
      '--source',
      fixturePath,
    ])
    const cases = [
      { name: 'without a look', look: null, intensity: 0, params: {} },
      {
        name: `with a look at ${STANDARD * 100}%`,
        look,
        intensity: STANDARD,
        params: { look: { path: cubePath, contract }, intensity: STANDARD },
      },
    ]
    const failures = []
    for (const entry of cases) {
      const rendered = await lmfg(workspace, [
        '--session',
        session.id,
        'render',
        'preview',
        '--max-pixels',
        '600000',
        '--quality',
        String(QUALITY),
        '--params-json',
        JSON.stringify({ schema: 'lmfg.params.v2', ...entry.params }),
      ])
      const { graph } = resolvePreviewColorPlan({
        intent: { ...NEUTRAL_USER_COLOR_INTENT, intensity: entry.intensity },
        look: entry.look,
        rawRenderExposure: frame.header.raw_render_exposure,
      })
      const rgba = renderCpuPreviewFrame({
        data: frame.data,
        width: frame.header.width,
        height: frame.header.height,
        graph,
      })
      const bytes = await encodePreviewFrameToJpeg(
        (options) => jpeg.createEncoder(options),
        {
          rgba,
          width: frame.header.width,
          height: frame.header.height,
          quality: QUALITY / 100,
        },
      )
      const lmfgJpeg = new Uint8Array(await readFile(rendered.output.path))
      const ours = new Uint8Array(bytes)
      const same =
        rendered.output.width === frame.header.width &&
        rendered.output.height === frame.header.height &&
        lmfgJpeg.length === ours.length &&
        lmfgJpeg.every((byte, index) => byte === ours[index])
      if (!same)
        failures.push(
          `${entry.name}: lmfg ${rendered.output.width}x${rendered.output.height} ${rendered.output.sha256}, ` +
            `reference frame ${frame.header.width}x${frame.header.height} ${ 
            createHash('sha256').update(ours).digest('hex')}`,
        )
    }
    return failures
  } finally {
    jpeg.dispose?.()
    await rm(workspace, { recursive: true, force: true })
  }
}
