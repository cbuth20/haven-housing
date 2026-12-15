import { defineConfig } from 'vitest/config'
import path from 'path'

/**
 * Integration tests: run against a local Supabase stack (`supabase start`),
 * never the hosted project (tests/integration/setup.ts refuses).
 * Run with `npm run test:integration`.
 */
export default defineConfig({
  test: {
    globals: true,
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['tests/integration/setup.ts'],
    // One database: files run one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
})
