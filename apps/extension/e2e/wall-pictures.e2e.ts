// Pictures of the wall of Choose Pictures… in its states, light and dark, compared with the committed
// ones. The panel's page stands in a tab of its own and is given the pictures of a page by the test,
// in place of the worker's answer; they come from this run's own server. `SQUURL_WALL_OUT` set to a
// folder keeps a copy at two pixels to the point.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BrowserContext,
  chromium,
  expect,
  type Page,
  test,
  type Worker,
} from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import { describeTarget, finishedPictures, type LastSave } from "../src/last-save.ts";
import type { PagePicture, PagePictures } from "../src/page-pictures.ts";
import type { State } from "../src/state.ts";
import { Pages } from "./wall-pages.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);
const OUT = process.env["SQUURL_WALL_OUT"];
const PAGE = { pageUrl: "https://journal.example.org/spring-type" };

let root: string;
let pages: Pages;
let context: BrowserContext;
let worker: Worker;

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-wall-pictures-"));
  if (OUT !== undefined) mkdirSync(OUT, { recursive: true });
  pages = await Pages.start();
  context = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium",
    ...(OUT !== undefined && { deviceScaleFactor: 2 }),
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

test.afterAll(async () => {
  await context?.close();
  pages?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

const one = (path: string, width: number, height: number, name = ""): PagePicture => ({
  kind: "image",
  address: path,
  shown: path,
  width,
  height,
  shape: width / height,
  name: name || (path.split("/").at(-1) ?? ""),
});
const drawn = (name: string, w: number, h: number, said = "") =>
  one(`/art/${name}-${w}x${h}.png`, w, h, said);
const loop = (name: string, width: number, height: number): PagePicture => ({
  ...one(`/samples/play/${name}.mp4`, width, height, "Title card, looping"),
  kind: "video",
  shown: "",
});

/**
 * A page with many: the library's own sample pictures for the copies, and flat ones of the same
 * shapes for the committed pictures, which weigh a tenth.
 */
const { pictures: SAMPLES } = JSON.parse(
  readFileSync(resolve(here, "../../../brand/samples/manifest.json"), "utf8"),
) as { pictures: { id: string; title: string; width: number; height: number }[] };
const gallery = SAMPLES.map(({ id, title, width, height }) =>
  OUT === undefined
    ? drawn(id, width, height, title)
    : one(`/samples/grid/${id}.webp`, width, height, title),
);

async function webp(page: Page, png: Buffer): Promise<Buffer> {
  const encoded = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    return canvas.toDataURL("image/webp", 0.6).split(",")[1] ?? "";
  }, png.toString("base64"));
  return Buffer.from(encoded, "base64");
}

const LONG =
  "A poster for the harbor festival in three colors, printed on the back of an older one, photographed on the wall it hung on";

const STATES: Record<
  string,
  Partial<PagePictures> & {
    /** The tiles that are pressed, or all of them. */
    press?: number[];
    /** What became of those that were sent; the rest is still on its way. */
    became?: State[];
    of?: number;
    foot?: boolean;
    refused?: boolean;
    keys?: string[];
  }
> = {
  gallery: { pictures: gallery },
  few: {
    pictures: [gallery[0], gallery[7], gallery[30]].filter(
      (g): g is PagePicture => g !== undefined,
    ),
    more: true,
    keys: ["ArrowRight"],
  },
  one: { pictures: [drawn("one", 1600, 1000, "The one")] },
  shapes: {
    pictures: [
      drawn("tower", 700, 9000, "A whole page"),
      drawn("banner", 4000, 260, "A banner"),
      drawn("clear-black", 900, 600, "A mark in black"),
      drawn("clear-white", 900, 600, "A mark in white"),
      { ...one("/refused/x-900x600.png", 900, 600, LONG), name: LONG },
      loop("loop-02", 1000, 750),
      { ...drawn("ground", 1400, 600, "Cut as the page cuts it"), width: 0, height: 0, shape: 1.2 },
      drawn("stand", 600, 1100, "שלום, עולם"),
    ],
  },
  chosen: { pictures: gallery, press: [0, 2, 5] },
  saving: { pictures: gallery, press: [0, 1, 2, 3, 5, 6], of: 6, became: [] },
  "some-failed": {
    pictures: gallery,
    press: [0, 1, 2, 5],
    of: 4,
    became: [
      { kind: "saved", queued: false },
      { kind: "saved", queued: false, there: true },
      { kind: "problem", reason: "not_fetchable" },
      { kind: "saved", queued: false },
    ],
  },
  foot: { pictures: gallery, beyond: 312, streams: 2, more: true, foot: true },
  none: { more: true },
  refused: { refused: true },
};

for (const [name, state] of Object.entries(STATES)) {
  for (const scheme of ["light", "dark"] as const) {
    test(`the wall: ${name}, ${scheme}`, async () => {
      await worker.evaluate(async () => {
        await chrome.storage.session.clear();
        await chrome.storage.session.set({ connection: "connected" });
      });
      const page = await context.newPage();
      await page.setViewportSize({ width: 640, height: 600 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto(`chrome-extension://${DEV_ID}/popup.html?__squurlTestStill`);
      const whole = (path: string) => (path === "" ? "" : `${pages.origin}${path}`);
      const answer = state.refused
        ? undefined
        : {
            page: PAGE,
            title: "Spring type specimens",
            pictures: (state.pictures ?? []).map((picture) => ({
              ...picture,
              address: whole(picture.address),
              shown: whole(picture.shown),
            })),
            beyond: state.beyond ?? 0,
            streams: state.streams ?? 0,
            more: state.more ?? false,
          };
      await page.evaluate((answer) => {
        chrome.runtime.sendMessage = (async (message: { type: string }) => {
          document.body.dataset["asked"] = message.type;
          return message.type === "pictures" ? answer : undefined;
        }) as never;
      }, answer);
      await page.getByRole("button", { name: "Choose Pictures…" }).click();
      const wall = page.frameLocator("iframe");
      await expect(page.locator("body")).toHaveClass("wall");
      for (const index of state.press ?? []) await wall.locator(".tile").nth(index).click();
      if (state.of !== undefined) {
        await wall.getByRole("button", { name: `Save ${state.of}` }).click();
        // The worker hears of it first, and only then is there something to follow.
        await expect(page.locator("body")).toHaveAttribute("data-asked", "take");
        const chosen = (state.press ?? []).map((index) => ({
          kind: "image" as const,
          address: answer?.pictures[index]?.address ?? "",
        }));
        const record: LastSave = {
          id: "fixture",
          phase: "saving",
          kind: "pictures",
          ...describeTarget("pictures", PAGE, "Spring type specimens"),
          at: Date.now() + 1000,
          retry: { info: PAGE },
          chosen: { what: "picture", marks: "sss...", again: [] },
        };
        const last =
          state.became?.length === state.of
            ? finishedPictures(record, chosen, state.became).last
            : record;
        await worker.evaluate((last) => chrome.storage.session.set({ lastSave: last }), last);
        await expect(wall.locator("#says")).toContainText(
          last.phase === "saving"
            ? "Saving 3 of 6…"
            : "2 saved to your Inbox, 1 was in Squurl already. 1 could not be saved.",
        );
      }
      for (const key of state.keys ?? []) await page.keyboard.press(key);
      if (state.foot) {
        await wall.locator("#scroller").evaluate((el) => el.scrollTo(0, el.scrollHeight));
      }
      // No tile's name in the bar, but where the keys are used.
      await page.mouse.move(300, 20);
      await expect
        .poll(() =>
          wall.locator("body").evaluate((body) =>
            [...body.querySelectorAll(".tile")]
              .filter((tile) => {
                const { top, bottom } = tile.getBoundingClientRect();
                return bottom > 0 && top < innerHeight;
              })
              .every((tile) => tile.matches(".in, .unseen")),
          ),
        )
        .toBe(true);
      await wall
        .locator("body")
        .evaluate((body) =>
          Promise.all([...body.querySelectorAll("img")].map((img) => img.decode().catch(() => {}))),
        );
      const picture = page.locator("body");
      if (OUT !== undefined) {
        await page.waitForTimeout(200);
        const png = await picture.screenshot({ path: join(OUT, `wall-${name}-${scheme}.png`) });
        // The site's own picture (apps/site/src/static/still).
        if (name === "chosen")
          writeFileSync(join(OUT, `wall-${scheme}.webp`), await webp(page, png));
      } else await expect(picture).toHaveScreenshot(`wall-${name}-${scheme}.png`);
      await page.close();
    });
  }
}
