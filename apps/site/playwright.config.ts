// Site tests against the BUILT site (dist/), served by scripts/serve.ts with the _headers rules
// applied, in Chromium and WebKit. Build first: `just site-test` does both.
import { defineConfig, devices } from "@playwright/test";
import {
  FIXTURE_DIST,
  FIXTURE_SHORTCUT_URL,
  FIXTURE_STORE_URL,
  fixturePort,
  sitePort,
} from "./tests/port.ts";

const port = sitePort();

export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  // Pictures take the workbench's rule: no differing pixel, at a 0.1 color threshold.
  expect: { timeout: 30_000, toHaveScreenshot: { maxDiffPixelRatio: 0, threshold: 0.1 } },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: [
    {
      command: `node scripts/serve.ts dist --port ${port}`,
      url: `http://127.0.0.1:${port}/`,
      // Never reuse: a server already on this port is not known to serve this checkout.
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // A second build: the site once released, listed in the store and with its Shortcut
      // published (apps/site/README.md).
      command:
        `SQUURL_RELEASE_FILE=tests/fixtures/release.json SQUURL_CHROME_STORE_URL=${FIXTURE_STORE_URL} ` +
        `SQUURL_SHORTCUT_URL=${FIXTURE_SHORTCUT_URL} ` +
        `vite build --outDir "$PWD/${FIXTURE_DIST}" --emptyOutDir --logLevel error && ` +
        `node scripts/serve.ts ${FIXTURE_DIST} --port ${fixturePort()}`,
      url: `http://127.0.0.1:${fixturePort()}/`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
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
