import { defineConfig, devices } from '@playwright/test'

const webkit = process.env.PLAYWRIGHT_ENGINE === 'webkit'
export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 12_000 },
  use: {
    ...devices[webkit ? 'Desktop Safari' : 'Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173/opencourse-library-repository/',
    launchOptions: webkit ? {} : { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
    trace: 'retain-on-failure',
    actionTimeout: 15_000,
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173/opencourse-library-repository/',
    reuseExistingServer: !process.env.CI,
  },
})
