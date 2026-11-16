import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: 90000,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    // An ordinary HTTP origin catches APIs that work only on localhost/HTTPS.
    launchOptions: { args: ['--host-resolver-rules=MAP accessdeck.test 127.0.0.1', '--no-proxy-server'] },
  },
});
