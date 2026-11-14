// Site tests against the BUILT site (dist/), served by scripts/serve.ts with the _headers rules
// applied, in Chromium and WebKit. Build first: `just site-test` does both.
import { defineConfig, devices } from "@playwright/test";
import { sitePort } from "./tests/port.ts";

const port = sitePort();

export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: `node scripts/serve.ts dist --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    // Never reuse: a server already on this port is not known to serve this checkout.
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
