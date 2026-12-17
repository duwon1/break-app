import { defineConfig } from '@playwright/test';

const port = process.env.PORT || 4178;

export default defineConfig({
  testDir: './tests',
  workers: 1,
  expect: { timeout: 2000 },
  use: { baseURL: `http://127.0.0.1:${port}`, channel: 'chrome' },
  webServer: {
    command: 'node server.js',
    url: `http://127.0.0.1:${port}`,
  },
});
