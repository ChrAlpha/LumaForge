import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: {
    lib: {
      entry: {
        index: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
        // The LUMIX card-name rule alone, for a page that names files
        // without loading the compiler.
        'card-names': fileURLToPath(
          new URL('./src/card-names.ts', import.meta.url),
        ),
        // The verdict gates alone, for a page that explains a verdict.
        verdict: fileURLToPath(new URL('./src/verdict.ts', import.meta.url)),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: [/^@lumaforge\//, 'zod'],
      output: { entryFileNames: '[name].js', chunkFileNames: '[name].js' },
    },
    sourcemap: true,
    target: 'es2022',
  },
  test: {
    name: '@lumaforge/look-compiler',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
