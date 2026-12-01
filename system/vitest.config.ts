import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx', 'tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'vendor/**', 'tests/e2e/**'],
    environment: 'node',
    testTimeout: 30000,
    reporters: ['default', 'json'],
    outputFile: { json: 'tests/results/unit-results.json' },
  },
});
