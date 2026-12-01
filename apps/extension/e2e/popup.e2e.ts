// Pictures of the popup in each state, light and dark, compared with the committed ones.
// Rendered from the popup's own page in the e2e build, with `chrome.storage.session` filled by the
// test and `?__squurlTestStill`, so the page asks nothing of the host and shows only the fixture.
// Stable because nothing in the popup depends on the clock, the network or a picture: only text,
// two inline glyphs and CSS, at a fixed width in the system font of this Mac.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test, type Worker } from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import type { LastSave } from "../src/last-save.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);

const IMAGE = {
  srcUrl: "https://journal.example.org/media/harbor-poster.png",
  pageUrl: "https://journal.example.org/harbor-posters",
};
const record = (over: Partial<LastSave>): LastSave => ({
  id: "fixture",
  phase: "saved",
  kind: "image",
  name: "harbor-poster.png",
  site: "journal.example.org",
  address: IMAGE.srcUrl,
  at: 0,
  retry: { info: IMAGE },
  ...over,
});

const STATES: Record<string, { last?: LastSave; connection: string }> = {
  saved: { last: record({}), connection: "connected" },
  saving: { last: record({ phase: "saving" }), connection: "connected" },
  "saved-for-later": { last: record({ phase: "queued" }), connection: "closed" },
  failed: { last: record({ phase: "failed", reason: "fetch_failed" }), connection: "connected" },
  "saved-link": {
    last: record({
      kind: "link",
      name: "journal.example.org/harbor-posters",
      address: IMAGE.pageUrl,
      retry: { info: { linkUrl: IMAGE.pageUrl, pageUrl: IMAGE.pageUrl } },
    }),
    connection: "connected",
  },
  "not-connected": { connection: "not_connected" },
  "nothing-yet": { connection: "connected" },
};

let root: string;
let context: BrowserContext;
let worker: Worker;

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-popup-"));
  context = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

test.afterAll(async () => {
  await context?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

for (const [name, state] of Object.entries(STATES)) {
  for (const scheme of ["light", "dark"] as const) {
    test(`the popup: ${name}, ${scheme}`, async () => {
      await worker.evaluate(
        async (items: Record<string, unknown>) => {
          await chrome.storage.session.clear();
          await chrome.storage.session.set(items);
        },
        state.last === undefined
          ? { connection: state.connection }
          : { lastSave: state.last, connection: state.connection },
      );
      const page = await context.newPage();
      await page.setViewportSize({ width: 320, height: 400 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`chrome-extension://${DEV_ID}/popup.html?__squurlTestStill`);
      await expect(page.locator("h1")).toBeVisible();
      if (state.last?.phase === "failed") {
        // Focus lands on the first button, and every control has a name.
        await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
        await expect(page.getByRole("button", { name: "Copy address" })).toBeVisible();
      }
      await expect(page.locator("body")).toHaveScreenshot(`popup-${name}-${scheme}.png`);
      await page.close();
    });
  }
}
