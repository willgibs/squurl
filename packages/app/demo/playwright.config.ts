// Local Playwright setup for the grid demo. Kept inside packages/app until
// the shared harness lands; see the grid lane report for what should move.
import { defineConfig, devices } from "@playwright/test";
import { demoPort } from "./port.ts";

const port = demoPort();

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${port}/`,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `pnpm exec vite --config demo/vite.config.ts --port ${port} --strictPort`,
    url: `http://localhost:${port}/`,
    // Never reuse: a server already on this port is not known to serve this checkout.
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
});
