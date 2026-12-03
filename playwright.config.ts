import { defineConfig, devices } from '@playwright/test'

/** BASE_URL позволяет проверить уже запущенную сборку (например, vite preview). */
const externalBaseUrl = process.env.BASE_URL

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: externalBaseUrl ?? 'http://localhost:5199',
    locale: 'ru-RU',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 860 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 760 } } },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: 'npm run dev -- --port 5199 --strictPort',
        url: 'http://localhost:5199',
        reuseExistingServer: true,
      },
})
