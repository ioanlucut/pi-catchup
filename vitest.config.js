import { configDefaults, defineConfig } from 'vitest/config';

// Unit tests resolve Pi from the locked devDependencies, so they run without a Pi install.
export default defineConfig({
  test: {
    globals: true,
    testTimeout: 20_000,
    include: ['*.test.ts'],
    // Pi loads the extension through its own loader in integration tests, which would double-count V8 coverage.
    exclude: [...configDefaults.exclude, '**/*.integration.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts', 'fixtures.ts'],
      reporter: ['text-summary'],
      thresholds: { statements: 93, branches: 90, functions: 95, lines: 97 },
    },
  },
});
