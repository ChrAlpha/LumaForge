import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root,
  build: {
    outDir: 'dist',
    emptyOutDir: !process.env.VITEST,
    lib: {
      entry: {
        index: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
        'candidate-worker': fileURLToPath(
          new URL('./src/workers/candidate-worker.ts', import.meta.url),
        ),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        /^node:/,
        /^@lumaforge\/(?!look-compiler$)/,
        'commander',
        'zod',
      ],
      output: {
        chunkFileNames: '[name].js',
        entryFileNames: '[name].js',
      },
    },
    sourcemap: true,
    target: 'es2022',
  },
  test: {
    name: '@lumaforge/lmfg-cli',
    environment: 'node',
    globals: false,
    include: ['src/**/*.test.ts'],
  },
})
