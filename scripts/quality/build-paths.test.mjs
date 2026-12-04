import { Buffer } from 'node:buffer'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The change detection of the build workflow, read from the workflow: each
// filter is a `grep -E` pattern, which these filters write in syntax that
// means the same as a JavaScript RegExp.
const workflow = readFileSync(
  new URL('../../.github/workflows/build.yml', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n')
const filter = (name) => {
  const [, source] = new RegExp(`^ +${name}='([^']+)'$`, 'm').exec(workflow)
  return new RegExp(source)
}
const forceAll = filter('force_all')
const jobs = Array.from(
  workflow.matchAll(/if matches "\$(\w+)"; then (\w+)=true; fi/g),
  ([, name, job]) => ({ job, pattern: filter(name) }),
)

function workflowStep(name) {
  const block = workflow
    .split(`      - name: ${name}\n`)[1]
    .split(/\n(?= {0,6}\S)/, 1)[0]
  const [settings, script] = block.split('        run: |\n')
  return { settings, script }
}

describe('build change detection', () => {
  let dir
  const git = (args, input) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Build test',
        '-c',
        'user.email=build@example.invalid',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'core.hooksPath=.git/no-hooks',
        ...args,
      ],
      { cwd: dir, input, encoding: 'utf8' },
    )

  function detectJobs(event, base, head = 'HEAD') {
    const output = `outputs-${event}-${base}-${head}`
    execFileSync('bash', ['-c', workflowStep('Detect changed paths').script], {
      cwd: dir,
      stdio: 'pipe',
      env: {
        EVENT_NAME: event,
        GITHUB_SHA: head,
        PR_BASE_SHA: event === 'pull_request' ? base : '',
        PUSH_BEFORE_SHA: event === 'pull_request' ? '' : base,
        GITHUB_OUTPUT: output,
      },
    })
    return readFileSync(join(dir, output), 'utf8').trim().split(/\r?\n/).sort()
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'lf-build-paths-'))
    git(['init', '--quiet'])
    git(['commit', '--quiet', '--allow-empty', '-m', 'Base'])
    writeFileSync(join(dir, 'README.md'), 'Documentation\n')
    git(['add', 'README.md'])
    git(['commit', '--quiet', '-m', 'Docs only'])
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it.each([
    ['workflow_dispatch', 'HEAD^', true],
    ['push', '', true],
    ['push', '0'.repeat(40), true],
    ['push', 'f'.repeat(40), true],
    ['push', 'HEAD^', false],
    ['pull_request', 'f'.repeat(40), true],
    ['pull_request', 'HEAD^', false],
  ])(
    'selects jobs for a docs-only tip on %s with base "%s"',
    (event, base, fullBuild) => {
      expect(detectJobs(event, base)).toEqual(
        jobs.map(({ job }) => `${job}=${fullBuild}`).sort(),
      )
    },
  )

  it.each([
    ['first', 'docs'],
    ['last', '.docs'],
  ])(
    'selects all jobs with .node-version %s in a diff over 64 KiB',
    (position, prefix) => {
      // All paths in the fixture tree share one blob.
      const blob = git(['rev-parse', 'HEAD:README.md']).trim()
      const docs = Array.from(
        { length: 2048 },
        (_, i) => `${prefix}-${'x'.repeat(96)}-${i}.md`,
      )
      const entries = ['.node-version', ...docs]
        .map((path) => `100644 blob ${blob}\t${path}\n`)
        .join('')
      const tree = git(['mktree'], entries).trim()
      const base = 'HEAD^'
      const head = git(
        ['commit-tree', tree, '-p', base],
        'Large change\n',
      ).trim()
      const diff = git(['diff', '--name-only', base, head, '--'])
      const edge = position === 'first' ? 0 : -1
      expect(Buffer.byteLength(diff)).toBeGreaterThan(64 * 1024)
      expect(diff.trimEnd().split(/\r?\n/).at(edge)).toBe('.node-version')
      expect(detectJobs('push', base, head)).toEqual(
        jobs.map(({ job }) => `${job}=true`).sort(),
      )
    },
  )
})

it.each([
  ['success', 0],
  ['failure', 1],
  ['cancelled', 1],
  ['skipped', 1],
])(
  'checks the aggregate gate when changes reports %s and all split jobs skip',
  (changes, exitCode) => {
    const { settings, script } = workflowStep('Check split build results')
    const needs = {
      ...Object.fromEntries(jobs.map(({ job }) => [job, 'skipped'])),
      changes,
      quality: 'success',
    }
    const env = Object.fromEntries(
      Array.from(
        settings.matchAll(/^ +(\w+): \$\{\{ needs\.(\w+)\.result \}\}$/gm),
        ([, variable, job]) => [variable, needs[job]],
      ),
    )
    const result = spawnSync('bash', ['-c', script], { env, encoding: 'utf8' })
    expect(result.status, result.stderr || result.stdout).toBe(exitCode)
  },
)

it('builds workspace dependencies before the app job loads its Playwright specs', () => {
  const app = workflow.split('\n  app:\n')[1].split(/\n {2}[\w-]+:\n/, 1)[0]
  const commands = Array.from(app.matchAll(/^ {8}run: (.+)$/gm), ([, run]) => run)
  const dependencies = commands.indexOf('pnpm cli:build:deps')
  const firstSmoke = commands.findIndex(run => run.startsWith('pnpm exec playwright test '))
  expect(dependencies).toBeGreaterThanOrEqual(0)
  expect(firstSmoke).toBeGreaterThan(dependencies)
})

it('caches the reference fixture apart from the shared smoke fixtures, on the runner that checks it', () => {
  const runner = /^ +if: \$\{\{ matrix\.os == 'ubuntu-26\.04' && matrix\.test-node-version == '' \}\}$/m
  const cache = workflowStep('Cache the reference frame fixture').settings
  const { settings: fetch } = workflowStep('Fetch the reference frame fixture')
  const { settings: check } = workflowStep('Check the reference frame against its fixture')
  for (const step of [cache, fetch, check]) expect(step).toMatch(runner)
  const [, key] = /^ +key: (.+)$/m.exec(cache)
  const shared = Array.from(workflow.matchAll(/^ +key: (.+raw-fixtures.+)$/gm), ([, k]) => k)
  expect(shared.length).toBeGreaterThan(0)
  expect(shared).not.toContain(key)
  expect(cache).toMatch(/path: packages\/luma-raw-runtime\/fixtures\/\.cache\/public\/raw-pixls-pixel-8-pro\.dng$/m)
})

/** The path-selected jobs a change to `file` runs. */
const jobsFor = (file) =>
  jobs
    .filter(({ pattern }) => forceAll.test(file) || pattern.test(file))
    .map(({ job }) => job)
    .sort()

it('selects the jobs that check each kind of change', () => {
  expect(jobs.map(({ job }) => job).sort()).toEqual([
    'app',
    'cli',
    'native',
    'parity',
    'runtime',
    'webgpu',
  ])
  const all = ['app', 'cli', 'native', 'parity', 'runtime', 'webgpu']
  for (const [file, expected] of [
    ['.github/actions/setup/action.yml', all],
    ['.github/workflows/build.yml', all],
    ['.node-version', all],
    ['pnpm-lock.yaml', all],
    // The tooling project of `pnpm test:app` runs the harness's unit test.
    ['scripts/webgpu/fixtures.test.mjs', ['app', 'webgpu']],
    // The WebGPU harness and the page the parity spec drives resolve their
    // sources through the app aliases.
    ['scripts/build/app-aliases.mjs', ['app', 'parity', 'webgpu']],
    ['tsconfig.json', ['app', 'parity', 'webgpu']],
    ['scripts/build/raw-route-html.test.ts', ['app', 'parity']],
    ['vite.config.ts', ['app', 'parity']],
    ['deploy.config.mjs', ['app']],
    ['playwright.config.ts', ['app', 'parity']],
    // Its version names the prebuilt artifacts the app build and lmfg run.
    ['packages/luma-native-artifacts/package.json', ['app', 'cli']],
    ['packages/look-compiler/src/targets/adobe-xmp.ts', ['cli', 'parity', 'runtime', 'webgpu']],
    ['packages/look-compiler/src/report.ts', ['cli', 'parity', 'runtime']],
    // The parity spec holds what the page keeps and compiles to the built lmfg.
    ['packages/lmfg-cli/src/cli.ts', ['cli', 'parity']],
    ['src/lib/looks/look-library.ts', ['app', 'parity']],
    ['src/modules/raw-processor/hooks/useLookCompile.ts', ['app', 'parity']],
    ['src/modules/raw-processor/components/ReferenceRenderStage.tsx', ['app', 'parity']],
    ['tests/browser/raw-look-parity.spec.ts', ['app', 'parity']],
    // The cli job checks the reference frame against the fixture it decodes.
    ['src/modules/raw-processor/assets/reference-frame.bin', ['app', 'cli', 'parity']],
    ['scripts/reference-frame/derive-reference-frame.mjs', ['cli']],
    // The cli job derives the landing's renders and facts again.
    ['src/modules/landing/assets/landing-renders.json', ['app', 'cli', 'parity']],
    ['scripts/landing/derive-landing-renders.mjs', ['cli']],
    // The tooling project of `pnpm test:app` runs the release script's tests.
    ['scripts/release/release.mjs', ['app']],
    ['packages/luma-raw-runtime/fixtures/public.lock.json', ['app', 'cli', 'runtime']],
    ['docs/README.md', []],
  ]) {
    expect(jobsFor(file), file).toEqual(expected)
  }
})
