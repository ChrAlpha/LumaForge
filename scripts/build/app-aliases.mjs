import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * String aliases for TypeScript `paths`: `x/*` mapped to `./y/*` becomes
 * `x` to `y`, and an exact `x` mapped to `./y` stays `x` to `y`. A string
 * alias also matches every `find/...` specifier, so the longest `find` comes
 * first and a package subpath precedes its root. A mapping one string alias
 * cannot express throws instead of resolving somewhere else.
 *
 * @param {Record<string, readonly string[]>} paths
 * @returns {{ find: string, path: string }[]}
 */
export function aliasesFromPaths(paths) {
  return Object.entries(paths)
    .map(([pattern, targets]) => {
      const wildcard = pattern.endsWith('/*')
      const [target, ...others] = targets
      const find = wildcard ? pattern.slice(0, -2) : pattern
      const path = String(target).slice(2, wildcard ? -2 : undefined)
      if (
        others.length > 0 ||
        typeof target !== 'string' ||
        !target.startsWith('./') ||
        target.endsWith('/*') !== wildcard ||
        `${find}${path}`.includes('*')
      ) {
        throw new Error(
          `tsconfig paths ${pattern} -> ${JSON.stringify(targets)} is not one ./ target with a trailing /* on both sides or neither`,
        )
      }
      return { find, path }
    })
    .sort((a, b) => b.find.length - a.find.length)
}

/**
 * The app's source aliases, in match order, read from `tsconfig.json`
 * `paths` (plain JSON), so the compiler, Vite, the test projects, the WebGPU
 * harness and the import-boundary lint rule resolve one list.
 */
export const APP_ALIASES = Object.freeze(
  aliasesFromPaths(
    JSON.parse(
      readFileSync(new URL('../../tsconfig.json', import.meta.url), 'utf8'),
    ).compilerOptions.paths,
  ).map((alias) => Object.freeze(alias)),
)

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** The aliases with absolute replacements, for Vite's `resolve.alias`. */
export function resolveAppAliases(rootDir = ROOT) {
  return APP_ALIASES.map(({ find, path }) => ({
    find,
    replacement: resolve(rootDir, path),
  }))
}
