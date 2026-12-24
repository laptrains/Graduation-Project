const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  testDir: './tests',
  outputDir: './node_modules/.cache/playwright-results',
  webServer: {
    command: 'npm run serve -- --host 127.0.0.1 --port 18180',
    url: 'http://127.0.0.1:18180',
    timeout: 120000,
    stdout: 'ignore'
  },
  use: {
    baseURL: 'http://127.0.0.1:18180',
    channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined)
  },
  expect: { timeout: 3500 },
  timeout: 15000
})
