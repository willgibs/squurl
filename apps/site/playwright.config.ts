// Site tests against the BUILT site (dist/), served by scripts/serve.ts with the _headers rules
// applied, in Chromium and WebKit. Build first: `just site-test` does both.
import { defineConfig, devices } from "@playwright/test";
import { FIXTURE_DIST, FIXTURE_STORE_URL, fixturePort, sitePort } from "./tests/port.ts";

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
  webServer: [
    {
      command: `node scripts/serve.ts dist --port ${port}`,
      url: `http://127.0.0.1:${port}/`,
      // Never reuse: a server already on this port is not known to serve this checkout.
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // A second build: the site once released and listed in the store (apps/site/README.md).
      command:
        `SQUURL_RELEASE_FILE=tests/fixtures/release.json SQUURL_CHROME_STORE_URL=${FIXTURE_STORE_URL} ` +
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
