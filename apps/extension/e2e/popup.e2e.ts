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
import type { After, Places } from "../src/after-save.ts";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import type { LastSave, Reading } from "../src/last-save.ts";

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

const ITEM = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const PAGE = "https://journal.example.org/spring-type";
const [SHOW, TYPE] = ["col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "col_01JD3R5V8Q2W6Y9Z0A1B2C3D5E"] as const;
const LONG = "Trade show stand, autumn, everything for the second hall";
const places: Places = {
  list: [
    { id: SHOW, name: "Trade Show" },
    { id: TYPE, name: LONG },
  ],
};
/** In the Inbox, without a note. */
const inbox: After = { items: [ITEM], note: "" };
const pageSave = (over: Partial<LastSave>) =>
  record({
    kind: "page",
    name: "Spring type specimens",
    address: PAGE,
    retry: { info: { pageUrl: PAGE }, title: "Spring type specimens" },
    item: ITEM,
    ...over,
  });

/** A state: what storage holds, whether the tab is one of the browser's own pages, and the switch
 * where it is not as it is at first. */
const STATES: Record<
  string,
  {
    last?: LastSave;
    connection: string;
    waiting?: number;
    own?: boolean;
    pictures?: boolean;
    reading?: Reading;
  }
> = {
  saved: { last: record({ item: ITEM, after: inbox }), connection: "connected" },
  "saved-by-older-app": { last: record({ item: ITEM }), connection: "connected" },
  "saved-to-collection": {
    last: pageSave({ after: { ...inbox, place: { id: SHOW, name: "Trade Show" } } }),
    connection: "connected",
  },
  "there-with-note": {
    last: pageSave({
      after: {
        ...inbox,
        there: [TYPE],
        note: "The two weights on the cover, and how the grid opens up on the second spread. Ask who set it.",
        said: { of: "note" },
      },
    }),
    connection: "connected",
  },
  "note-changed": {
    last: pageSave({
      after: {
        ...inbox,
        note: "The two weights on the cover",
        said: { of: "note", problem: "changed" },
      },
    }),
    connection: "connected",
  },
  "there-in-trash": {
    last: pageSave({ after: { items: [ITEM], there: null, away: "trash" } }),
    connection: "connected",
  },
  "saved-then-closed": {
    last: pageSave({ after: { ...inbox, place: { id: SHOW, name: "Trade Show" } } }),
    connection: "closed",
  },
  captured: {
    last: pageSave({ kind: "capture", thumb: "THUMB", after: inbox }),
    connection: "connected",
  },
  reading: {
    reading: { name: "Spring type specimens", done: 4, of: 12, thumb: "THUMB" },
    connection: "connected",
  },
  "captured-first-screens": {
    last: pageSave({ kind: "whole", thumb: "THUMB", extent: { screens: 20 }, after: inbox }),
    connection: "connected",
  },
  "saved-page": { last: pageSave({ after: inbox }), connection: "connected" },
  "saved-page-picture": {
    last: pageSave({ thumb: "THUMB", after: inbox }),
    connection: "connected",
  },
  "closed-waiting": { connection: "closed", waiting: 3 },
  "own-page": { connection: "connected", own: true },
  saving: { last: record({ phase: "saving" }), connection: "connected" },
  "saved-for-later": { last: record({ phase: "queued" }), connection: "closed" },
  failed: { last: record({ phase: "failed", reason: "fetch_failed" }), connection: "connected" },
  streams: {
    last: record({
      phase: "failed",
      reason: "streams",
      kind: "video",
      name: "Title cards",
      address: "",
    }),
    connection: "connected",
  },
  "saving-pictures": {
    last: pageSave({
      phase: "saving",
      kind: "pictures",
      chosen: { what: "picture", marks: "sssssss.....", again: [] },
    }),
    connection: "connected",
  },
  "saved-some-pictures": {
    last: pageSave({
      kind: "pictures",
      reason: "not_fetchable",
      after: {
        items: Array.from({ length: 9 }, (_, n) => `itm_01JD3R5V8Q2W6Y9Z0A1B2C3D${n}F`),
        place: { id: SHOW, name: "Trade Show" },
      },
      chosen: {
        what: "picture",
        marks: "ssdsssssssff",
        again: [{ kind: "image", address: IMAGE.srcUrl, reason: "not_fetchable" }],
      },
    }),
    connection: "connected",
  },
  "saved-link": {
    last: record({
      kind: "link",
      name: "journal.example.org/harbor-posters",
      address: IMAGE.pageUrl,
      retry: { info: { linkUrl: IMAGE.pageUrl, pageUrl: IMAGE.pageUrl } },
      after: inbox,
    }),
    connection: "connected",
  },
  "not-connected": { connection: "not_connected" },
  "nothing-yet": { connection: "connected" },
  "no-picture": { connection: "connected", pictures: false },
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
      const items: Record<string, unknown> = { connection: state.connection };
      if (state.waiting !== undefined) items["waiting"] = state.waiting;
      if (state.last !== undefined) items["lastSave"] = state.last;
      if (state.reading !== undefined) items["reading"] = state.reading;
      if (state.last?.after !== undefined) items["places"] = places;
      await worker.evaluate(async (items: Record<string, unknown>) => {
        const last = (items["lastSave"] ?? items["reading"]) as { thumb?: string } | undefined;
        // The capture's small picture, drawn here the way the worker makes one (a JPEG).
        if (last?.thumb === "THUMB") {
          const canvas = new OffscreenCanvas(96, 72);
          const g = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
          g.fillStyle = "#f4efe6";
          g.fillRect(0, 0, 96, 72);
          g.fillStyle = "#1f2a44";
          g.fillRect(10, 10, 52, 10);
          g.fillStyle = "#c2582b";
          g.fillRect(10, 28, 34, 34);
          g.fillStyle = "#8a8f99";
          for (const y of [30, 40, 50]) g.fillRect(52, y, 34, 4);
          const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let text = "";
          for (const b of bytes) text += String.fromCharCode(b);
          last.thumb = `data:image/jpeg;base64,${btoa(text)}`;
        }
        await chrome.storage.session.clear();
        await chrome.storage.session.set(items);
      }, items);
      await worker.evaluate(
        (on) => chrome.storage.local.set({ pagePicture: on }),
        state.pictures ?? true,
      );
      const page = await context.newPage();
      await page.setViewportSize({ width: 320, height: 500 });
      await page.emulateMedia({ colorScheme: scheme });
      const own = state.own === true ? "&__squurlTestTab=other" : "";
      await page.goto(`chrome-extension://${DEV_ID}/popup.html?__squurlTestStill${own}`);
      await expect(page.locator("#body p, #body h1").first()).toBeVisible();
      if ((state.last ?? state.reading)?.thumb !== undefined) {
        await expect(page.locator(".th img")).toHaveJSProperty("complete", true);
      }
      if (state.last?.reason === "streams") {
        // Neither a second try nor its address helps with a stream.
        await expect(page.locator("#actions button")).toHaveCount(0);
      } else if (state.last?.phase === "failed") {
        // Focus lands on the first button, and every control has a name.
        await expect(page.getByRole("button", { name: "Try Again" })).toBeFocused();
        await expect(page.getByRole("button", { name: "Copy Address" })).toBeVisible();
      }
      // Two axes: every sign centered 24 px from the left, every end 14 px from the right.
      const axes = await page.evaluate(() => {
        const boxes = (what: string) =>
          [...document.querySelectorAll(what)]
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0);
        return {
          signs: boxes(".mark, .rows svg").map((r) => r.left + r.width / 2),
          ends: boxes(".status, .switch").map((r) => document.body.clientWidth - r.right),
        };
      });
      expect(new Set(axes.signs)).toEqual(new Set([24]));
      expect(new Set(axes.ends)).toEqual(new Set([14]));
      await expect(page.locator("body")).toHaveScreenshot(`popup-${name}-${scheme}.png`);
      await page.close();
    });
  }
}
