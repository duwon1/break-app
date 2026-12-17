import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

process.env.APP_FILE = 'server-fixed.js';

export default defineConfig({
  ...base,
  webServer: { ...base.webServer, command: 'node server-fixed.js' },
});
