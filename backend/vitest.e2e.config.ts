import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC preserves Nest decorator metadata (esbuild does not).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: { include: ['test/**/*.e2e-spec.ts'], testTimeout: 30_000, pool: 'forks', maxWorkers: 1, fileParallelism: false },
});
