import { defineConfig } from '@playwright/test';

/** Drives the real site with the real test networks behind it. Nothing is mocked, so a green run means it works today. */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  timeout: 120_000,
  expect: { timeout: 45_000 },
  fullyParallel: true,
  workers: 3,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: process.env.SITE ?? 'https://leyden-pay.vercel.app',
    // CI has its own Chromium. At home the installed Chrome will do.
    channel: process.env.CI ? undefined : 'chrome',
    screenshot: 'only-on-failure',
    // A button that is not there should fail the test at once, not after two minutes.
    actionTimeout: 30_000,
  },
});
