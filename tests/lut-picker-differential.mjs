// Run from a checkout containing the reference revision:
// pnpm test:lut-picker [gamut ...]
// Optional gamut names partition the exhaustive state walk. The baseline comparison always runs in full.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { build } from 'vite'

const reference = 'e3b093db'
const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'lumaforge-picker-'))
const runtime = 'packages/luma-color-runtime'
const look = 'src/modules/raw-processor/services/look'
const bundle = async (name, entry, colorRuntime) => {
  const outDir = join(scratch, 'bundles', name)
  await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@lumaforge/luma-color-runtime': colorRuntime } },
    build: {
      outDir,
      lib: { entry, formats: ['es'], fileName: () => 'index.mjs' },
      rollupOptions: { external: [/^node:/] },
    },
  })
  return import(pathToFileURL(join(outDir, 'index.mjs')).href)
}

try {
  const archive = execFileSync(
    'git',
    [
      'archive',
      reference,
      runtime,
      'tsconfig.json',
      join(look, 'lut-contract.ts'),
    ],
    { cwd: root, maxBuffer: 32 * 1024 * 1024 },
  )
  execFileSync('tar', ['-xf', '-', '-C', scratch], { input: archive })
  await symlink(
    join(root, 'node_modules'),
    join(scratch, 'node_modules'),
    'dir',
  )
  execFileSync('pnpm', ['run', 'build'], {
    cwd: join(scratch, runtime),
    stdio: 'inherit',
  })
  const oldRuntime = join(scratch, runtime, 'dist/index.js')
  const old = await import(pathToFileURL(oldRuntime).href)
  const baseline = await bundle(
    'baseline',
    join(scratch, look, 'lut-contract.ts'),
    oldRuntime,
  )
  const currentRuntime = join(root, runtime, 'src/index.ts')
  const picker = await bundle(
    'picker',
    join(root, look, 'lut-picker-model.ts'),
    currentRuntime,
  )
  const current = await bundle('runtime', currentRuntime, currentRuntime)
  const { COLOR_GAMUTS } = await bundle(
    'registry',
    join(root, runtime, 'src/registry.ts'),
    currentRuntime,
  )
  const profiles = current.TIER1_LUT_COLOR_PROFILES
  const gamuts = Object.keys(COLOR_GAMUTS)
  const transfers = Object.keys(current.TRANSFER_FUNCTIONS)
  const counts = {
    checked: 0,
    identical: 0,
    'new-display-input': 0,
    'display-linear-output': 0,
    'new-rec709-display-encoding': 0,
    refused: 0,
    retainedOutputs: 0,
  }

  for (const input of profiles) {
    for (const gamut of gamuts) {
      for (const transfer of transfers) {
        for (const range of ['full', 'legal']) {
          const output = { gamut, transfer, range, sourceProfile: input }
          const outputCarrier = {
            ...input,
            inputGamut: gamut,
            inputTransfer: transfer,
            inputRange: range,
          }
          const previous = baseline.composeLUTContractProfile(
            input,
            outputCarrier,
          )
          const draft = picker.selectOutput(
            picker.selectInput({ draft: {} }, input),
            output,
          )
          const actual = picker.pickerApplication(draft)
          const pair = [input.id, gamut, transfer, range].join('/')
          counts.checked++
          let difference
          let expected = previous
          if (
            input.role === 'display-look' &&
            !old.hasDisplayLikeInput(input)
          ) {
            difference = 'new-display-input'
            expected = { ...previous, role: 'display-look' }
          } else if (input.role === 'display-look' && transfer === 'linear') {
            difference = 'display-linear-output'
            expected = { ...previous, role: 'display-look' }
          } else if (
            gamut === 'srgb-rec709' &&
            !old.getTransferFunction(transfer) &&
            current.hasDisplayLikeInput(outputCarrier)
          ) {
            difference = 'new-rec709-display-encoding'
            expected = {
              ...previous,
              role:
                input.role === 'display-look'
                  ? 'display-look'
                  : 'combined-look-output',
            }
          }

          if (transfer === 'linear' && input.role !== 'display-look') {
            assert.deepEqual(actual, { reason: 'output-transfer-linear' }, pair)
            counts.refused++
          } else {
            assert.deepEqual(actual.contract, expected, pair)
            if (previous.role === actual.contract.role) counts.identical++
            else {
              assert.ok(difference, pair)
              counts[difference]++
            }
          }

          // Inject each possible applied output into the real option list.
          // Draft every registry input over it and check the retained row.
          const display = current.getLUTColorProfile('display-p3-srgb')
          const applied = {
            ...display,
            outputGamut: gamut,
            outputTransfer: transfer,
            outputRange: range,
          }
          const state = picker.selectInput({ applied, draft: {} }, input)
          const view = picker.deriveLUTPicker(state, [])
          const rows = [
            ...view.outputs.suggested,
            ...view.outputs.groups.flatMap((group) => group.items),
          ]
          const pressed = rows.filter((row) => row.selected)
          assert.equal(pressed.length, 1, pair)
          assert.equal(pressed[0].value.sourceProfile, applied, pair)
          assert.equal(pressed[0].value.gamut, gamut, pair)
          assert.equal(pressed[0].value.transfer, transfer, pair)
          assert.equal(pressed[0].value.range, range, pair)
          assert.equal(pressed[0].reason, actual.reason, pair)
          if (input.id === display.id)
            assert.equal(view.apply.contract, applied, pair)
          else assert.deepEqual(view.apply, actual, pair)
          counts.retainedOutputs++
        }
      }
    }
  }
  assert.equal(
    counts.checked,
    counts.identical +
      counts.refused +
      counts['new-display-input'] +
      counts['display-linear-output'] +
      counts['new-rec709-display-encoding'],
  )
  process.stdout.write(
    JSON.stringify(
      {
        reference,
        inputs: profiles.length,
        gamuts: gamuts.length,
        transfers: transfers.length,
        ranges: 2,
        ...counts,
      },
      null,
      2,
    ),
  )

  process.stdout.write('\n')

  // A file may already declare any admitted output, even one with no
  // registry row. Cross each of these file contexts with every parser
  // suggestion shape and all four roles, using the app suite's same graph.
  const { checkSequences, pickerFiles } = await bundle(
    'invariants',
    join(root, look, 'lut-picker-invariants.fixture.ts'),
    currentRuntime,
  )
  const files = pickerFiles.map(
    ([sourceName]) =>
      current.resolveLUTProfile({
        title: 'QuuxZaf',
        sourceName,
        comments: [],
      }).recommendations ?? [],
  )
  const totals = { contexts: 0, states: 0, sequences: 0 }
  const requested = process.argv.slice(2)
  const walkGamuts = requested.length ? requested : gamuts
  for (const gamut of walkGamuts) {
    assert.ok(gamuts.includes(gamut), gamut)
    for (const transfer of transfers) {
      for (const range of ['full', 'legal']) {
        for (const role of [
          'display-look',
          'scene-creative',
          'technical-output',
          'combined-look-output',
        ]) {
          const input = current.getLUTColorProfile(
            role === 'display-look'
              ? 'display-p3-srgb'
              : 'panasonic-vgamut-vlog',
          )
          const applied = {
            ...input,
            role,
            outputGamut: gamut,
            outputTransfer: transfer,
            outputRange: range,
          }
          if (current.resolveUnsupportedLUTOutputReason(applied)) continue
          for (const suggestions of files) {
            const result = checkSequences(applied, suggestions)
            totals.contexts++
            totals.states += result.states
            totals.sequences += result.sequences
          }
        }
      }
    }
    process.stdout.write(`${JSON.stringify({ gamut, ...totals })}\n`)
  }
} finally {
  await rm(scratch, { recursive: true, force: true })
}
