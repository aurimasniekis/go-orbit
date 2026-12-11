import { defineConfig, devices } from '@playwright/test'

// Some hosts cannot sandbox Chromium; E2E_CHROMIUM_ARGS passes extra launch flags (unset in CI: stock behaviour).
const extraArgs = process.env.E2E_CHROMIUM_ARGS?.split(/\s+/).filter(Boolean) ?? []

// Each spec file gets its own demo server per project (e2e/server.ts, wired
// through the baseURL fixture in e2e/fixtures.ts), so there is no webServer
// here. E2E_OUTPUT_DIR keeps parallel checkouts' artefacts apart.
export default defineConfig({
  testDir: './e2e',
  outputDir: process.env.E2E_OUTPUT_DIR ?? 'test-results',
  fullyParallel: false,
  // One worker: each spec starts its own demo server, and a single browser keeps hosts with limited slots stable.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // The demo server's timezone; "today" in the browser must agree with the server's.
  use: {
    trace: 'retain-on-failure',
    timezoneId: 'Europe/Vilnius',
    locale: 'en-GB',
    launchOptions: { args: extraArgs },
    ...(extraArgs.length ? { chromiumSandbox: false } : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // iPhone 14 viewport, touch and user agent, rendered with Chromium.
    { name: 'phone', use: { ...devices['iPhone 14'], browserName: 'chromium', defaultBrowserType: 'chromium' } },
    // The narrowest supported screen (iPhone SE class): the Trash flows run here too.
    { name: 'phone-320', testMatch: /trash\.spec\.ts/, use: { ...devices['iPhone 14'], viewport: { width: 320, height: 640 }, browserName: 'chromium', defaultBrowserType: 'chromium' } },
  ],
})
