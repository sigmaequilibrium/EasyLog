import { defineConfig } from '@playwright/test';

// Tests the built app: "bun run test:browser" builds it first. TEST_PORT moves the test servers to other ports.
const port = Number(process.env.TEST_PORT || 3310) + 1;

export default defineConfig({
  testDir: 'tests/browser',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // A phone in Sydney. Single tests choose another size.
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    // The service worker would answer requests that the tests want to see. The tests that need it turn it on.
    serviceWorkers: 'block',
    // Nothing leaves this computer: requests to any other go to a proxy that does not exist
    proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' },
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }
  },
  webServer: {
    command: 'npm start',
    url: `http://127.0.0.1:${port}/api/health`,
    env: { PORT: String(port), NODE_OPTIONS: '--import ./tests/support/local-only.mjs' }
  }
});
