import { createHash } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { staleBuild } from "./scripts/fresh-build.ts";
import { SCREENSHOT } from "./tests/helpers/same-picture.ts";

// A build older than its sources would test the old bundle and pass: stop and name the fix.
const stale = staleBuild();
if (stale) throw new Error(stale);

// One port per checkout, and never a running server: worktrees share the machine, and reusing
// another checkout's server on a fixed port would test (and baseline) its build instead.
// The ports in that range Chromium and WebKit refuse to load (IRC and the like): a checkout whose
// path hashed to 6667 failed every test with ERR_UNSAFE_PORT and WebKit's endless load.
const UNSAFE = new Set([6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697]);
let port =
  Number(process.env.WORKBENCH_PORT) ||
  6100 +
    (createHash("sha1")
      .update(import.meta.dirname)
      .digest()
      .readUInt16BE(0) %
      800);
while (UNSAFE.has(port)) port += 1;
const mac = process.platform === "darwin";

/**
 * WORKBENCH_LATE_PICTURES=1500, or "1500 fails": the pictures of new saves come so many milliseconds
 * after them, or fail at first and come after as long again. The mock has them at once, which hides
 * what the app does in between.
 */
function latePictures(): string {
  const [after, fails] = (process.env.WORKBENCH_LATE_PICTURES ?? "").split(" ");
  return after ? JSON.stringify({ after: Number(after), failsFirst: fails === "fails" }) : "";
}

// Screenshot baselines are generated on macOS only (font rasterisation differs per OS),
// so the snapshot projects exist only there.
export default defineConfig({
  testDir: "./tests",
  outputDir: "./.ui-out/results",
  snapshotPathTemplate: "{snapshotDir}/{arg}{ext}",
  snapshotDir: "./baselines",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // GitHub's machines have three or four cores, and one page with its browser keeps more than one busy:
  // three at a time doubled every test's own time, and tests with real deadlines missed them.
  ...(process.env.CI ? { workers: 2 } : {}),
  // A run with a limit ends itself, and says what failed and how many never ran; one that is stopped
  // from outside says neither. So each failure is told at once as well.
  globalTimeout: Number(process.env.WORKBENCH_MINUTES ?? 0) * 60_000,
  reporter: [["list", { printFailuresInline: true }]],
  expect: {
    toHaveScreenshot: SCREENSHOT,
  },
  // On GitHub nobody can run a failed test again and look, so each leaves its trace. Without the film
  // of the page, which those Macs draw without a graphics card: it alone made every test a quarter
  // longer. The trace still shows the page at each step.
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: process.env.CI ? { mode: "retain-on-failure", screenshots: false } : "off",
  },
  webServer: {
    command: "node scripts/serve.mjs",
    url: `http://127.0.0.1:${port}/index.json`,
    reuseExistingServer: false,
    env: { PORT: String(port), LATE_PICTURES: latePictures() },
  },
  projects: [
    ...(mac
      ? [
          {
            name: "snap",
            testMatch: "snap/*.spec.ts",
            timeout: 120_000,
            use: {
              ...devices["Desktop Safari"],
              viewport: { width: 400, height: 300 },
              deviceScaleFactor: 2,
              // A picture that differs is kept beside the one it should be: no trace says more.
              trace: "off" as const,
              // Dates and numbers follow the person's locale and time zone: pinned so a picture
              // does not depend on the machine that takes it.
              locale: "en-US",
              timezoneId: "America/New_York",
            },
          },
        ]
      : []),
    {
      // `just bench clicks` (tests/bench/clicks.spec.ts): never in ui-test, macOS or not.
      name: "bench",
      testMatch: "bench/*.spec.ts",
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "interaction-webkit",
      testMatch: "interaction/*.spec.ts",
      // Names are the same in every engine: Chromium walks the stories for them.
      testIgnore: "interaction/names.spec.ts",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "interaction-chromium",
      testMatch: "interaction/*.spec.ts",
      // Tagged @mac: what only the Mac's own font or keys can show. GitHub runs Chromium on Linux, and
      // these on a Mac (`just ui-test chromium mac`).
      ...(mac ? {} : { grepInvert: /@mac/ }),
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
