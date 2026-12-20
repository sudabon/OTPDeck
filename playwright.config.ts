import { defineConfig } from '@playwright/test';
import { E2E_PORT } from './tests/e2e/constants';
import type { E2EOptions } from './tests/e2e/fixtures';

// 拡張を読み込んだブラウザを使うため、テストごとに永続コンテキストを起動する（tests/e2e/fixtures.ts）。
export default defineConfig<E2EOptions>({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  webServer: {
    command: 'node tests/e2e/server.mjs',
    url: `http://127.0.0.1:${E2E_PORT}/health`,
    reuseExistingServer: !process.env.CI,
    env: { E2E_PORT: String(E2E_PORT) },
  },
  projects: [
    { name: 'dpr1', use: { dpr: 1 } },
    { name: 'dpr2', use: { dpr: 2 } },
  ],
});
