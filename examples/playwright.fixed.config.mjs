import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

export default defineConfig({
  ...base,
  webServer: { ...base.webServer, command: 'node server-fixed.js' },
});
