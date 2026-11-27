import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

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

it.each([
  ['workflow_dispatch', ''],
  ['push', '0'.repeat(40)],
])('selects every job for %s without a comparison base', (event, before) => {
  const [, detect] = /id: detect\n[\s\S]*?run: \|\n([\s\S]*?)\n {2}\S/.exec(workflow)
  const dir = mkdtempSync(join(tmpdir(), 'lf-build-paths-'))
  try {
    execFileSync('bash', ['-c', detect], {
      cwd: dir,
      env: {
        EVENT_NAME: event,
        GITHUB_SHA: 'HEAD',
        PR_BASE_SHA: '',
        PUSH_BEFORE_SHA: before,
        GITHUB_OUTPUT: 'outputs',
      },
    })
    const outputs = readFileSync(join(dir, 'outputs'), 'utf8')
    expect(outputs.trim().split(/\r?\n/).sort()).toEqual(
      jobs.map(({ job }) => `${job}=true`).sort(),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
    'runtime',
    'webgpu',
  ])
  const all = ['app', 'cli', 'native', 'runtime', 'webgpu']
  for (const [file, expected] of [
    ['.github/actions/setup/action.yml', all],
    ['.github/workflows/build.yml', all],
    ['.node-version', all],
    ['pnpm-lock.yaml', all],
    // The tooling project of `pnpm test:app` runs the harness's unit test.
    ['scripts/webgpu/fixtures.test.mjs', ['app', 'webgpu']],
    // The WebGPU harness resolves its sources through the app aliases.
    ['scripts/build/app-aliases.mjs', ['app', 'webgpu']],
    ['tsconfig.json', ['app', 'webgpu']],
    ['scripts/build/raw-route-html.test.ts', ['app']],
    ['deploy.config.mjs', ['app']],
    ['playwright.config.ts', ['app']],
    // Its version names the prebuilt artifacts the app build and lmfg run.
    ['packages/luma-native-artifacts/package.json', ['app', 'cli']],
    ['docs/README.md', []],
  ]) {
    expect(jobsFor(file), file).toEqual(expected)
  }
})
