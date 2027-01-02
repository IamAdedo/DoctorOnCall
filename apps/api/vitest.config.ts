import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// NestJS relies on decorator metadata, which esbuild does not emit;
// SWC handles it (see .swcrc).
export default defineConfig({
  plugins: [swc.vite()],
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Argon2id password hashing dominates the lockout integration test.
    testTimeout: 30_000,
    // Integration suites each spin up a Postgres container; running files in
    // parallel starves the machine (hook timeouts, cascading failures).
    fileParallelism: false,
    hookTimeout: 120_000,
  },
});
