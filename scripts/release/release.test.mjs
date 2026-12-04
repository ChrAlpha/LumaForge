import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  distTag,
  hasVersionHeading,
  integrityOf,
  planRelease,
  publishEntries,
  readWorkspacePackages,
  releaseOrder,
  unreleasedEntries,
} from './release.mjs'

const pkg = (name, dependencies = [], extra = {}) => ({
  dir: `/repo/packages/${name}`,
  name,
  version: '1.0.0',
  private: false,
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
          { name: '@x/engine', version: '0.3.0', hidden: false, dependencies: ['@x/color'] },
          { name: '@x/compiler', version: '0.1.0', hidden: true, dependencies: [] },
        ]),
      )
      expect(packages).toHaveLength(2)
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

  it('fails when the registry does not report the packed bytes after an upload', async () => {
    const npm = registry()
    npm.upload = async () => {}
    await expect(publishEntries([entry('engine'), entry('cli')], npm)).rejects.toThrow(
      /reports no version after the upload/,
    )
  })
})
