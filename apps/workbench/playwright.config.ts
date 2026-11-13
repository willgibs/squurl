import { defineConfig, devices } from "@playwright/test";

const port = 6007;
const mac = process.platform === "darwin";

// Screenshot baselines are generated on macOS only (font rasterisation differs per OS),
// so the snapshot projects exist only there.
export default defineConfig({
  testDir: "./tests",
  outputDir: "./.ui-out/results",
  snapshotPathTemplate: "{snapshotDir}/{arg}{ext}",
  snapshotDir: "./baselines",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0, threshold: 0.1 },
  },
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "off" },
  webServer: {
    command: "node scripts/serve.mjs",
    url: `http://127.0.0.1:${port}/index.json`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(port) },
  },
  projects: [
    ...(mac
      ? [
          {
            name: "snap",
            testMatch: "snap/*.spec.ts",
            use: {
              ...devices["Desktop Safari"],
              viewport: { width: 400, height: 300 },
              deviceScaleFactor: 2,
            },
          },
          {
            name: "film",
            testMatch: "film/*.spec.ts",
            use: {
              ...devices["Desktop Safari"],
              viewport: { width: 400, height: 300 },
              deviceScaleFactor: 2,
            },
          },
        ]
      : []),
    {
      name: "interaction-webkit",
      testMatch: "interaction/*.spec.ts",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "interaction-chromium",
      testMatch: "interaction/*.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
