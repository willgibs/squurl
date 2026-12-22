// The sample library: the public-domain museum works the live demo and the home's fragments show.
// Their files, their record (brand/samples/manifest.json), the PROVENANCE.md block and the demo's
// data file are checked against each other here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import {
  buildLibrary,
  checkWords,
  cutTitle,
  LIBRARY_FILE,
  PROVENANCE_FILE,
  provenanceLines,
  readManifest,
  withSamplesBlock,
} from "../scripts/samples.ts";
import { COLLECTION_COVERS, FIND_RESULTS, PHONE_CARDS } from "../src/content/samples.ts";

const STATIC = fileURLToPath(new URL("../src/static/", import.meta.url));
const pictures = readManifest();
const files = (dir: "grid" | "full") =>
  readdirSync(join(STATIC, "samples", dir)).map((name) => `samples/${dir}/${name}`);

/** A WebP file's width and height, from its header (lossy, lossless or extended). */
function webpSize(bytes: Buffer): [number, number] {
  const chunk = bytes.toString("latin1", 12, 16);
  if (chunk === "VP8 ") return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  if (chunk === "VP8L") {
    const v = bytes.readUInt32LE(21);
    return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
  }
  return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
}

test("every sample picture is a small WebP of the decided size, and only those", () => {
  const all = [...files("grid"), ...files("full")];
  expect(all.length).toBe(2 * pictures.length);
  expect(new Set(all)).toEqual(new Set(pictures.flatMap((p) => [p.files.grid, p.files.full])));
  let total = 0;
  for (const file of all) {
    const bytes = readFileSync(join(STATIC, file));
    total += bytes.length;
    expect(bytes.length, file).toBeLessThanOrEqual(350_000);
    expect(bytes.toString("latin1", 0, 4) + bytes.toString("latin1", 8, 12), file).toBe("RIFFWEBP");
    const [w, h] = webpSize(bytes);
    if (file.includes("/grid/")) expect(w, file).toBe(480);
    else expect(Math.max(w, h), file).toBe(1400);
  }
  expect(total).toBeLessThan(28_000_000);
});

test("PROVENANCE.md has one line for each sample picture and none for a picture not there", () => {
  const markdown = readFileSync(PROVENANCE_FILE, "utf8");
  expect(markdown, "run `pnpm --filter @squurl/site samples`").toBe(
    withSamplesBlock(markdown, pictures),
  );
  const block = markdown.slice(
    markdown.indexOf("<!-- samples:begin -->"),
    markdown.indexOf("<!-- samples:end -->"),
  );
  const named = [...block.matchAll(/`apps\/site\/src\/static\/(samples\/[^`]+)`/g)].map(
    (m) => m[1],
  );
  expect(new Set(named)).toEqual(new Set([...files("grid"), ...files("full")]));
  for (const file of named) expect(statSync(join(STATIC, file as string)).size).toBeGreaterThan(0);
});

test("a picture trimmed to the object's edge says so in PROVENANCE, and its box is on record", () => {
  const plain = pictures.find((p) => !p.crop);
  if (!plain) throw new Error("no untrimmed picture");
  const crop = { x: 118, y: 236, width: 3762, height: 3259 };
  const [untrimmed, trimmed] = provenanceLines([plain, { ...plain, crop }]);
  expect(untrimmed).not.toContain("Trimmed");
  expect(trimmed).toBe(
    untrimmed?.replace(". Public domain (", ". Trimmed to the object's edge. Public domain ("),
  );
  for (const n of Object.values(crop)) expect(trimmed).not.toContain(String(n));

  const cropped = pictures.filter((p) => p.crop);
  expect(cropped.map((p) => p.id).sort()).toEqual(["cma-126086", "met-216471", "met-447014"]);
  for (const p of cropped) {
    // The committed files are the box made smaller: the same shape, to a pixel of rounding.
    const box = p.crop as NonNullable<typeof p.crop>;
    expect(Math.abs(box.width / box.height - p.width / p.height), p.id).toBeLessThan(0.002);
    expect(Math.min(box.x, box.y), p.id).toBeGreaterThanOrEqual(0);
  }
});

test("the demo's data file is the one scripts/samples.ts writes from the manifest", () => {
  expect(
    JSON.parse(readFileSync(LIBRARY_FILE, "utf8")),
    "run `pnpm --filter @squurl/site samples`",
  ).toEqual(buildLibrary(pictures));
});

test("words from outside that could hide something are refused, and a long title is cut", () => {
  const [first] = pictures;
  if (!first) throw new Error("no pictures");
  for (const title of [
    "one\ntwo",
    "a\u0007b",
    "abc\u202Etxt",
    "in\u200Bvisible",
    "x <!-- samples:end -->",
  ])
    expect(() => checkWords([{ ...first, title }]), JSON.stringify(title)).toThrow();
  expect(() => checkWords([{ ...first, text: "TWO\nLINES" }])).not.toThrow();
  expect(cutTitle(`${"word ".repeat(30)}`)).toBe(`${"word ".repeat(16).trimEnd()}…`);
  expect(cutTitle(`${"a".repeat(79)}\u{1F600}b`)).toBe(`${"a".repeat(79)}…`);
});

test("the home's fragments name only pictures in the manifest", () => {
  const ids = new Set(pictures.map((p) => p.id));
  const named = [
    ...COLLECTION_COVERS.flat(),
    ...[...FIND_RESULTS, ...PHONE_CARDS.flat()].map((a) => a.id),
  ];
  for (const id of named) expect(ids.has(id), id).toBe(true);
});

test("the home says where the demo's pictures come from", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#live-hint")).toContainText(
    "The pictures are public-domain works from three museums.",
  );
});

test("the demo shows the sample pictures and links each back to its museum", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/demo");
  const grid = page.locator("img[src*='/samples/grid/']");
  await expect(grid.first()).toBeVisible();

  await page.locator("[role='option']").nth(1).dblclick();
  await expect
    .poll(() => asked.find((path) => path.startsWith("/samples/full/")))
    .toMatch(/^\/samples\/full\/(met|aic|cma)-[\d.]+\.webp$/);
  const file = asked.find((path) => path.startsWith("/samples/full/")) ?? "";
  const picture = pictures.find((p) => `/${p.files.full}` === file);
  expect(picture, file).toBeDefined();
  const source = page.locator("aside[aria-label='Inspector'] a.sq-shell-link");
  await expect(source).toHaveAttribute("href", picture?.page ?? "");
  await expect(source).toHaveText(picture?.museum ?? "");
});

/** The demo's worker, wherever the build put it. */
const WORKER = "**/assets/mock-worker-*.js";

/**
 * Every clock of the page and of the sample library's worker starts at `time` and runs on. The
 * worker's own script carries its share: neither `page.clock` nor an init script reaches a worker.
 */
async function openedAt(page: Page, time: Date): Promise<void> {
  const script = `{
    const Real = Date;
    const ahead = ${time.getTime()} - Real.now();
    globalThis.Date = class extends Real {
      constructor(...given) {
        if (given.length > 0) super(...given);
        else super(Real.now() + ahead);
      }
      static now() {
        return Real.now() + ahead;
      }
    };
  }\n`;
  await page.addInitScript(script);
  await page.route(WORKER, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: script + (await response.text()) });
  });
}

test("the demo's days are the visitor's own, years from now", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // Midday, so the few minutes of the test are one day in any time zone.
  await openedAt(page, new Date(2041, 5, 15, 12));
  await page.goto("/demo");
  const cards = page.locator(".sq-shell-grid [role='option']");
  const search = page.locator("input[aria-label='Search this view']");
  await expect(cards.first()).toBeVisible();

  // Moved to the Trash now: all of its thirty days are left.
  await cards.first().click();
  await page.keyboard.press("Delete");
  await page.getByRole("link", { name: /^Trash/ }).click();
  await expect(cards).toHaveCount(1);
  await cards.first().hover();
  await expect(cards.first().locator(".sq-grid-caption")).toHaveText("30 days left");

  // Added now: a search for today finds it, and the samples are older.
  await page.getByRole("link", { name: /^All/ }).click();
  await page.locator("input[type='file']").setInputFiles({
    name: "added-now.png",
    mimeType: "image/png",
    buffer: readFileSync(join(STATIC, "first-open/opening-squurl-the-first-time.png")),
  });
  await search.fill("added:today");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Added: Today. Remove" })).toBeVisible();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("aria-label", /added-now/);

  // The samples are spread over the ninety days before: some this month, more before it.
  await page.getByRole("button", { name: "Added: Today. Remove" }).click();
  await search.fill("added:last 30");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Added: Last 30 days. Remove" })).toBeVisible();
  await expect.poll(() => cards.count()).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test("a sample library that does not load says so, and Try Again opens it", async ({ page }) => {
  await page.route(WORKER, (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto("/demo");
  const said = page.getByRole("alert").filter({ hasText: "The library could not be opened" });
  await expect(said).toBeVisible();
  await expect(page.locator("[data-settling]")).toHaveCount(0);

  await page.unroute(WORKER);
  await said.getByRole("button", { name: "Try Again" }).click();
  await expect(page.locator("img[src*='/samples/grid/']").first()).toBeVisible();
  await expect(said).toHaveCount(0);
});

test("the built demo carries the picture list once, in its worker", () => {
  const assets = fileURLToPath(new URL("../dist/assets/", import.meta.url));
  const titles = buildLibrary(pictures).items.map((i) => i.title);
  const longest = titles.sort((a, b) => b.length - a.length)[0] ?? "";
  const holding = readdirSync(assets).filter((f) =>
    readFileSync(join(assets, f), "utf8").includes(longest),
  );
  expect(holding).toEqual([expect.stringMatching(/^mock-worker-.*\.js$/)]);
});

test("the two pictures that left are gone, and the demo's collections keep their counts", () => {
  const ids = pictures.map((p) => p.id);
  expect(ids).not.toContain("met-637486");
  expect(ids).not.toContain("met-49779");
  const { items } = buildLibrary(pictures);
  const count = (name: string) => items.filter((i) => i.collections?.includes(name)).length;
  expect(items).toHaveLength(177);
  expect(count("Posters")).toBe(9);
  expect(count("Type & lettering")).toBe(12);
  expect(items.filter((i) => !i.collections)).toHaveLength(32);
});

/**
 * Pictures kept off the demo's first frame and its collections' covers, where a scan's edge or a
 * mark would show: their ages in the manifest are the greatest of their collection, or of the
 * Inbox when unfiled.
 */
const KEPT_BACK: readonly string[] = [
  "met-813076",
  "met-267087",
  "met-824488",
  "cma-445581",
  "met-854659",
  "met-448906",
];

test("a picture kept back is on no cover and not in the demo's first frame", () => {
  const { items } = buildLibrary(pictures);
  const newest = [...items].sort((a, b) => a.age - b.age);
  for (const id of KEPT_BACK) {
    const item = items.find((i) => i.file === id);
    expect(item, id).toBeDefined();
    const group = newest.filter((i) => i.collections?.[0] === item?.collections?.[0]);
    // Among the oldest of its collection, or of the Inbox: far from a cover's three and the first frame.
    expect(
      group.slice(-KEPT_BACK.length).map((i) => i.file),
      id,
    ).toContain(id);
    expect(newest.slice(0, 16).map((i) => i.file)).not.toContain(id);
  }
});

test("the built site ships no generated sample art", async ({ request }) => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  expect(readdirSync(dist)).not.toContain("sample-art");
  const res = await request.get("/sample-art/0.png");
  expect(res.headers()["content-type"] ?? "").not.toContain("image/png");
});
