import { fileURLToPath } from 'node:url'

import { defineProject } from 'vitest/config'

import { resolveAppAliases } from './scripts/build/app-aliases.mjs'

const ROOT = fileURLToPath(new URL('.', import.meta.url))

// The repository tooling project: build, CI, deploy, native-runtime and
// quality scripts, the Vite plugins, the browser specs' support modules and
// the root Vite config test, in Node.
export default defineProject({
  root: ROOT,
  resolve: {
    // The WebGPU harness resolves the workspace packages to their sources
    // through the app aliases, never a stale package build, so its fixture
    // test reads the same sources.
    alias: resolveAppAliases(ROOT),
  },
  test: {
    name: 'tooling',
    environment: 'node',
    include: [
      'scripts/**/*.{test,spec}.{ts,js,mjs}',
      'plugins/**/*.{test,spec}.{ts,js,mjs}',
      'tests/browser/support/**/*.test.ts',
      '*.{test,spec}.{ts,js,mjs}',
    ],
    // Replaces the default exclude, which skips `*.config.*` files and so
    // would hide `vite.config.test.ts`.
    exclude: ['**/node_modules/**', '**/dist/**'],
    globals: false,
  },
})
