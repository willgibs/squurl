import { defineConfig } from "@playwright/test";
import { engine } from "./engine.ts";

const browserName = engine();
// The workers read this file again, and are told rather than asked to look.
if (!process.env.TEST_WORKER_INDEX) {
  process.env.SQUURL_REAL_ENGINE = browserName;
  console.log(
    browserName === "webkit"
      ? "real: in WebKit"
      : "real: in Chromium, not in WebKit, which draws nothing while a display sleeps",
  );
}

export default defineConfig({
  testDir: ".",
  testMatch: "*.walk.ts",
  outputDir: "../test-results/real",
  // Each walk has a service, a library and a browser page of its own.
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [["list", { printFailuresInline: true }]],
  // How long something may hang, not how long it may take: every wait is for a state.
  timeout: 240_000,
  expect: { timeout: 30_000 },
  use: {
    browserName,
    actionTimeout: 30_000,
    trace: process.env.CI ? { mode: "retain-on-failure", screenshots: false } : "off",
  },
});
