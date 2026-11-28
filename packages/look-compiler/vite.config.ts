import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: {
    lib: {
      entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    rollupOptions: { external: [/^@lumaforge\//, 'zod'] },
    sourcemap: true,
    target: 'es2022',
  },
  test: {
    name: '@lumaforge/look-compiler',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
