import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { aliasesFromPaths, APP_ALIASES } from './app-aliases.mjs'

const read = (path) =>
  JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))

// Node entries the browser app never imports; lmfg and the runtime tests
// consume them from dist.
const NODE_ONLY = [
  '@lumaforge/luma-jpeg-runtime/node',
  '@lumaforge/luma-raw-runtime/node',
]

describe('aliasesFromPaths', () => {
  it('maps wildcard and exact paths, a subpath before its root', () => {
    expect(
      aliasesFromPaths({
        '~/*': ['./src/*'],
        '@pkg': ['./package.json'],
        '@x/rt': ['./packages/rt/src/index.ts'],
        '@x/rt/wgsl': ['./packages/rt/src/wgsl.ts'],
      }),
    ).toEqual([
      { find: '@x/rt/wgsl', path: 'packages/rt/src/wgsl.ts' },
      { find: '@x/rt', path: 'packages/rt/src/index.ts' },
      { find: '@pkg', path: 'package.json' },
      { find: '~', path: 'src' },
    ])
  })

  it('refuses a mapping a string alias cannot express', () => {
    for (const paths of [
      { '@x/a': ['./a.ts', './b.ts'] },
      { '@x/a': [] },
      { '@x/*': ['./x.ts'] },
      { '@x/a': ['./x/*'] },
      { '@x/*/a': ['./x/*/a'] },
      { '@x/a': ['x.ts'] },
    ]) {
      expect(() => aliasesFromPaths(paths), JSON.stringify(paths)).toThrow(
        Object.keys(paths)[0],
      )
    }
  })
})

describe('app aliases', () => {
  it('points every alias at an existing source, none behind an earlier one', () => {
    expect(APP_ALIASES.length).toBeGreaterThan(0)
    for (const { path } of APP_ALIASES) {
      expect(existsSync(new URL(`../../${path}`, import.meta.url)), path).toBe(
        true,
      )
    }
    APP_ALIASES.forEach(({ find }, index) => {
      const shadowed = APP_ALIASES.slice(index + 1).filter((later) =>
        later.find.startsWith(`${find}/`),
      )
      expect(shadowed, `${find} precedes its subpaths`).toEqual([])
    })
  })

  it('aliases every export subpath of an aliased package', () => {
    const finds = new Set(APP_ALIASES.map(({ find }) => find))
    const packages = new Set(
      APP_ALIASES.filter(({ path }) => path.startsWith('packages/')).map(
        ({ path }) => path.split('/').slice(0, 2).join('/'),
      ),
    )
    for (const dir of packages) {
      const { name, exports } = read(`${dir}/package.json`)
      for (const subpath of Object.keys(exports)) {
        const specifier = subpath === '.' ? name : `${name}${subpath.slice(1)}`
        if (NODE_ONLY.includes(specifier)) continue
        expect(finds, `${specifier} has an app alias`).toContain(specifier)
      }
    }
  })
})
