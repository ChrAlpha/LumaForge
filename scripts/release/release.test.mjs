import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  checkInstalledSources,
  distTag,
  entryFiles,
  hasVersionHeading,
  installSpecs,
  integrityOf,
  planRelease,
  publishEntries,
  readWorkspacePackages,
  releaseOrder,
  unreleasedEntries,
} from './release.mjs'

const REPOSITORY = 'https://github.com/chralpha/lumaforge'

const pkg = (name, dependencies = [], extra = {}) => ({
  dir: `/repo/packages/${name}`,
  directory: `packages/${name}`,
  name,
  version: '1.0.0',
  private: false,
  repository: {
    type: 'git',
    url: 'git+https://github.com/ChrAlpha/LumaForge.git',
    directory: `packages/${name}`,
  },
  dependencies,
  ...extra,
})

const released = (version) =>
  `# Changelog\n\n## ${version} - 2026-12-05\n\n### Added\n\n- A thing.\n`

describe('release order', () => {
  it('puts each public package after its workspace dependencies', () => {
    const order = releaseOrder([
      pkg('cli', ['engine', 'artifacts']),
      pkg('engine', ['color']),
      pkg('color'),
      pkg('artifacts'),
      pkg('compiler', ['color'], { private: true }),
    ]).map(({ name }) => name)

    expect(order).toEqual(['artifacts', 'color', 'engine', 'cli'])
  })

  it('refuses a dependency cycle', () => {
    expect(() => releaseOrder([pkg('a', ['b']), pkg('b', ['a'])])).toThrow(
      /cycle/,
    )
  })

  it('reads the workspace packages and their workspace dependencies', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'release-test-'))
    try {
      const write = async (dir, manifest) => {
        await mkdir(path.join(root, 'packages', dir), { recursive: true })
        await writeFile(
          path.join(root, 'packages', dir, 'package.json'),
          JSON.stringify(manifest),
        )
      }
      await write('engine', {
        name: '@x/engine',
        version: '0.3.0',
        dependencies: { '@x/color': 'workspace:*', zod: '^4.0.0' },
        peerDependencies: { '@x/jpeg': 'workspace:*' },
        devDependencies: { '@x/compiler': 'workspace:*' },
      })
      await write('compiler', { name: '@x/compiler', version: '0.1.0', private: true })
      await mkdir(path.join(root, 'packages', 'empty'))

      const packages = await readWorkspacePackages(root)
      expect(
        packages.map(({ name, version, private: hidden, dependencies }) => ({
          name,
          version,
          hidden,
          dependencies,
        })),
      ).toEqual(
        expect.arrayContaining([
          {
            name: '@x/engine',
            version: '0.3.0',
            hidden: false,
            dependencies: ['@x/jpeg', '@x/color'],
          },
          { name: '@x/compiler', version: '0.1.0', hidden: true, dependencies: [] },
        ]),
      )
      expect(packages).toHaveLength(2)

      await writeFile(path.join(root, 'packages', 'empty', 'package.json'), '{')
      await expect(readWorkspacePackages(root)).rejects.toThrow(SyntaxError)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('changelogs', () => {
  it('reads the entries under Unreleased up to the next heading', () => {
    const changelog =
      '# Changelog\n\n## Unreleased\n\n### Breaking\n\n- Gone.\n\n## 0.2.0 - 2026-10-12\n\n- Old.\n'
    expect(unreleasedEntries(changelog)).toEqual(['### Breaking', '- Gone.'])
    expect(unreleasedEntries('# Changelog\n\n## Unreleased\n\n## 0.2.0 - 2026-10-12\n')).toEqual([])
    expect(unreleasedEntries(released('0.3.0'))).toEqual([])
  })

  it('finds a dated heading for exactly that version', () => {
    expect(hasVersionHeading(released('0.3.0'), '0.3.0')).toBe(true)
    expect(hasVersionHeading(released('0.3.0'), '0.3.1')).toBe(false)
    expect(hasVersionHeading('## 0.3.0 - Unreleased\n', '0.3.0')).toBe(false)
    expect(hasVersionHeading(released('0.30.0'), '0.3.0')).toBe(false)
  })

  it('tags a prerelease next and a release latest', () => {
    expect(distTag('0.3.0')).toBe('latest')
    expect(distTag('0.3.0-rc.1')).toBe('next')
  })
})

describe('the release plan', () => {
  const plan = (packages, { changelogs = {}, onNpm = [] } = {}) =>
    planRelease(packages, {
      repositoryUrl: REPOSITORY,
      readChangelog: async ({ name }) => changelogs[name] ?? released('1.0.0'),
      published: async (name, version) => onNpm.includes(`${name}@${version}`),
    })

  it('publishes each version npm lacks, in order', async () => {
    const result = await plan([pkg('cli', ['engine']), pkg('engine')], {
      onNpm: ['engine@1.0.0'],
    })
    expect(result.refusals).toEqual([])
    expect(result.entries.map(({ name, publish }) => [name, publish])).toEqual([
      ['engine', false],
      ['cli', true],
    ])
  })

  it('refuses while a package has unreleased entries, published or not', async () => {
    const result = await plan([pkg('engine'), pkg('cli', ['engine'])], {
      onNpm: ['engine@1.0.0', 'cli@1.0.0'],
      changelogs: {
        engine: '# Changelog\n\n## Unreleased\n\n- New.\n\n## 1.0.0 - 2026-12-05\n',
      },
    })
    expect(result.refusals).toEqual([
      'engine: its CHANGELOG has entries under Unreleased.',
    ])
  })

  it('requires a dated heading only for a version it publishes', async () => {
    const result = await plan([pkg('engine'), pkg('cli', ['engine'])], {
      onNpm: ['engine@1.0.0'],
      changelogs: { engine: '# Changelog\n', cli: '# Changelog\n' },
    })
    expect(result.refusals).toEqual([
      'cli 1.0.0: its CHANGELOG has no dated heading for this version.',
    ])
  })

  it('refuses a package whose manifest does not name this repository and its directory', async () => {
    const result = await plan([
      pkg('engine', [], { repository: null }),
      pkg('cli', [], {
        repository: { url: 'https://github.com/ChrAlpha/LumaForge', directory: 'packages/engine' },
      }),
      pkg('color', [], { repository: { url: 'https://github.com/someone/else', directory: 'packages/color' } }),
    ])
    expect(result.refusals).toEqual([
      `cli: its package.json repository is not ${REPOSITORY}, directory packages/cli.`,
      `color: its package.json repository is not ${REPOSITORY}, directory packages/color.`,
      `engine: its package.json repository is not ${REPOSITORY}, directory packages/engine.`,
    ])
  })

  it('refuses a public package that depends on a private one', async () => {
    const result = await plan([
      pkg('cli', ['compiler']),
      pkg('compiler', [], { private: true }),
    ])
    expect(result.refusals).toEqual([
      'cli: depends on the private package compiler.',
    ])
  })
})

describe('publishing', () => {
  const bytes = new TextEncoder().encode('tarball')
  const integrity = integrityOf(bytes)
  const entry = (name, publish = true) => ({ name, version: '1.0.0', publish, integrity })

  function registry(initial = {}) {
    const state = new Map(Object.entries(initial))
    const uploads = []
    return {
      uploads,
      state,
      registryIntegrity: async (name) => state.get(name) ?? null,
      upload: async ({ name }) => {
        uploads.push(name)
        state.set(name, integrity)
      },
      log: () => {},
      wait: async () => {},
    }
  }

  it('hashes a tarball as npm reports it', () => {
    expect(integrity).toMatch(/^sha512-[A-Za-z0-9+/]+=*$/)
  })

  it('uploads the planned versions in order and reads each back', async () => {
    const npm = registry()
    await publishEntries([entry('engine'), entry('kept', false), entry('cli')], npm)
    expect(npm.uploads).toEqual(['engine', 'cli'])
  })

  it('skips a version the registry already holds with the packed bytes', async () => {
    const npm = registry({ engine: integrity })
    await publishEntries([entry('engine'), entry('cli')], npm)
    expect(npm.uploads).toEqual(['cli'])
  })

  it('refuses before uploading over other bytes', async () => {
    const npm = registry({ engine: 'sha512-other' })
    await expect(publishEntries([entry('engine')], npm)).rejects.toThrow(
      /npm holds other bytes/,
    )
    expect(npm.uploads).toEqual([])
  })

  it('accepts an upload whose answer was lost once the registry holds it', async () => {
    const npm = registry()
    npm.upload = async ({ name }) => {
      npm.state.set(name, integrity)
      throw new Error('socket hang up')
    }
    await expect(publishEntries([entry('engine')], npm)).resolves.toBeUndefined()
  })

  it('waits for a new version the registry does not show at once', async () => {
    const npm = registry()
    const reads = []
    let shown = 0
    npm.upload = async ({ name }) => {
      npm.uploads.push(name)
    }
    npm.registryIntegrity = async (name) => {
      reads.push(name)
      // The registry shows an upload only after it has been asked twice.
      if (npm.uploads.includes(name) && ++shown > 2) return integrity
      return null
    }
    await publishEntries([entry('engine')], npm)
    expect(npm.uploads).toEqual(['engine'])
    expect(reads).toEqual(['engine', 'engine', 'engine', 'engine'])
  })

  it('stops waiting after its attempts', async () => {
    const npm = registry()
    let reads = 0
    npm.upload = async () => {}
    npm.registryIntegrity = async () => {
      reads += 1
      return null
    }
    await expect(publishEntries([entry('engine')], { ...npm, attempts: 3 })).rejects.toThrow(
      /reports no version after the upload/,
    )
    // One read before the upload, then three after it.
    expect(reads).toBe(4)
  })

  it('fails when the registry does not report the packed bytes after an upload', async () => {
    const npm = registry()
    npm.upload = async () => {}
    await expect(publishEntries([entry('engine'), entry('cli')], npm)).rejects.toThrow(
      /reports no version after the upload/,
    )
  })
})

describe('the scratch install', () => {
  const entries = [
    { name: '@x/engine', version: '1.0.0', publish: false },
    { name: '@x/cli', version: '1.1.0', publish: true, tarball: '/out/x-cli-1.1.0.tgz' },
  ]

  it('installs a new version from its tarball and one npm holds from npm', () => {
    expect(installSpecs(entries)).toEqual(['@x/engine@1.0.0', '/out/x-cli-1.1.0.tgz'])
  })

  it('refuses a version that did not come from where the release ships it', () => {
    const lockfile = (engine, cli) => ({
      packages: {
        'node_modules/@x/engine': { resolved: engine },
        'node_modules/@x/cli': { resolved: cli },
      },
    })
    expect(() =>
      checkInstalledSources(
        lockfile('https://registry.npmjs.org/@x/engine/-/engine-1.0.0.tgz', 'file:../out/x-cli-1.1.0.tgz'),
        entries,
      ),
    ).not.toThrow()
    // The dependent ships against npm's engine, so it is tested against it.
    expect(() =>
      checkInstalledSources(lockfile('file:../out/x-engine-1.0.0.tgz', 'file:../out/x-cli-1.1.0.tgz'), entries),
    ).toThrow('@x/engine installed from file:../out/x-engine-1.0.0.tgz, not npm.')
    expect(() =>
      checkInstalledSources(
        lockfile('https://registry.npmjs.org/@x/engine/-/engine-1.0.0.tgz', 'https://registry.npmjs.org/@x/cli/-/cli-1.1.0.tgz'),
        entries,
      ),
    ).toThrow(/@x\/cli installed from .*, not its tarball\./)
  })

  it('lists every file a manifest points a consumer at', () => {
    expect(
      entryFiles({
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './wgsl': { import: './dist/wgsl.js' },
        },
        bin: { lmfg: './bin/lmfg.mjs' },
        types: './dist/index.d.ts',
      }),
    ).toEqual(['bin/lmfg.mjs', 'dist/index.d.ts', 'dist/index.js', 'dist/wgsl.js'])
    expect(entryFiles({ bin: './bin/x.mjs', main: 'index.js' })).toEqual(['bin/x.mjs', 'index.js'])
  })
})
