// Browser tests for this app. They run the real index.html in headless Chromium
// at phone width and never reach the internet: tests/fixtures.js blocks every
// request that is not to the local test server.
const { defineConfig } = require('@playwright/test');

const PORT = Number(process.env.TEST_PORT || 4181);

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  timeout: 45_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    // Phone width (a typical Android phone in portrait).
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    // Users are in the US; tests that care about the day set this explicitly too.
    timezoneId: 'America/Los_Angeles',
    locale: 'en-US',
    colorScheme: 'dark',
    acceptDownloads: true,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      // Lets a machine without Playwright's own Chromium point at another build.
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: process.env.CHROMIUM_PATH ? ['--no-sandbox'] : [],
    },
  },
  webServer: {
    command: `node tests/server.js ${PORT}`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    // Never reuse a server already running: it could be another Life app's.
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
