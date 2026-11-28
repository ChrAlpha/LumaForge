import { defineConfig } from 'vitest/config'

// Each package keeps its own config (environment, globals, includes and the
// dist entries its Node tests consume); the aggregate only names it.
function packageProject(dir: string, config = 'vite.config.ts') {
  return {
    extends: `./packages/${dir}/${config}`,
    root: `./packages/${dir}`,
    test: { name: dir },
  }
}

export default defineConfig({
  test: {
    projects: [
      './vitest.app.config.ts',
      './vitest.tooling.config.ts',
      packageProject('look-compiler'),
      packageProject('luma-color-runtime'),
      packageProject('luma-raw-runtime'),
      packageProject('luma-jpeg-runtime'),
      packageProject('render-engine'),
      packageProject('lmfg-cli'),
      packageProject('lmfg-mcp'),
      packageProject('luma-native-artifacts', 'vitest.config.mjs'),
    ],
  },
})
