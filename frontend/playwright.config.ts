import { defineConfig } from '@playwright/test';
import path from 'node:path';

const tmpRoot = process.env.FARMJOB_TMP_DIR
  ? path.resolve(process.env.FARMJOB_TMP_DIR)
  : path.resolve(import.meta.dirname, '..', '.farmjob-tmp', 'playwright-run');

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  outputDir: path.join(tmpRoot, 'test-results'),
  timeout: 30_000,
  expect: {
    timeout: 6_000,
  },
  fullyParallel: true,
  workers: 3,
  retries: 0,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    headless: true,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
});
