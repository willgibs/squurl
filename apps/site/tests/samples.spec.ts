// The sample library in the live demo, and its pictures on the home page. What the files
// hold is checked against their record in scripts/samples.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import samples from "@squurl/core-mock/sample-library" with { type: "json" };

const STATIC = fileURLToPath(new URL("../src/static/", import.meta.url));

test("every picture the home page names is one of the sample library, and is there", async ({
  request,
}) => {
  const html = await (await request.get("/")).text();
  const ids = new Set(samples.items.map((item) => item.file));
  const named = new Set(
    [...html.matchAll(/\/samples\/(?:small|grid)\/([\w-]+)\.webp/g)].map((m) => m[0]),
  );
  // What the search answers with, which the script shows.
  const answers = html.match(/data-answers="([^"]+)"/)?.[1]?.replaceAll("&quot;", '"') ?? "";
  for (const [, id] of answers.matchAll(/"([a-z]+-\d+)"/g)) named.add(`/samples/small/${id}.webp`);
  expect(named.size).toBeGreaterThan(30);
  for (const path of named) {
    expect(ids, path).toContain(path.replace(/^.*\/|\.webp$/g, ""));
    const res = await request.get(path);
    expect(res.headers()["content-type"], path).toBe("image/webp");
  }
});

test("the home says where its pictures come from", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer")).toContainText(
    "The pictures are a sample library made for Squurl. The brands in them are invented.",
  );
});

test("the demo shows the sample pictures and says where each is from", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/demo");
  const grid = page.locator("img[src*='/samples/grid/']");
  await expect(grid.first()).toBeVisible();

  await page.locator("[role='option']").nth(1).dblclick();
  await expect
    .poll(() => asked.find((path) => path.startsWith("/samples/full/")))
    .toMatch(/^\/samples\/full\/[a-z0-9-]+\.webp$/);
  const path = asked.find((asked) => asked.startsWith("/samples/full/")) ?? "";
  const item = samples.items.find(({ file }) => path === `/samples/full/${file}.webp`);
  expect(item, path).toBeDefined();
  const source = page.locator("aside[aria-label='Inspector'] a.sq-shell-link");
  await expect(source).toHaveAttribute("href", item?.sourceUrl ?? "");
  await expect(source).toHaveText("Squurl sample library");
});

test("screenshots of one app are one stack in the Inbox, and it opens to all of them", async ({
  page,
}) => {
  const shots = samples.items.filter((item) => "screenshotOf" in item);
  await page.goto("/demo");
  await page.getByText("Inbox", { exact: true }).click();
  const stack = page.getByRole("option", { name: `${shots.length} screenshots of Harbor` });
  await expect(stack.locator("img").first()).toHaveJSProperty("complete", true);
  await stack.dblclick();
  await expect(page.getByRole("option")).toHaveCount(shots.length);
  const shown = page.locator("[role='option'] img[src*='/samples/grid/']");
  await expect
    .poll(() =>
      shown.evaluateAll((els) =>
        els.map((el) => new URL((el as HTMLImageElement).src).pathname).sort(),
      ),
    )
    .toEqual(shots.map(({ file }) => `/samples/grid/${file}.webp`).sort());
});

test("a board says what each of its pictures is for", async ({ page }) => {
  const board = samples.boards.find((b) => "takes" in b);
  await page.goto("/demo");
  await page.getByText(board?.name ?? "", { exact: true }).click();
  const pictures = board?.blocks.flatMap((block) => block.pictures) ?? [];
  await expect(page.locator(".sq-take__line")).toHaveCount(pictures.length);
  await expect(page.locator(".sq-take__line").filter({ hasText: "Not This" })).toHaveCount(1);
});

test("a maker's name shows everything by them", async ({ page }) => {
  const [work] = samples.items.filter((item) => "author" in item).reverse();
  const by = samples.items.filter((item) => "author" in item && item.author === work?.author);
  await page.goto("/demo");
  await page.getByRole("option", { name: work?.title as string }).dblclick();
  await page.getByRole("button", { name: work?.author as string, exact: true }).click();
  await expect(page.getByRole("option")).toHaveCount(by.length);
});

test("a sample that is a video plays when it is opened, from the site's own file", async ({
  page,
}) => {
  const refused: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text());
  });
  const loop = samples.items.findLast((item) => "seconds" in item);
  expect(loop).toBeDefined();
  await page.goto("/demo");
  const search = page.locator(".sq-shell-search .sq-search-input");
  await search.fill(loop?.title ?? "");
  await search.press("Enter");
  const card = page.getByRole("option", { name: loop?.title ?? "" }).first();
  await expect(card).toBeVisible();
  await card.dblclick();
  const video = page.locator("video");
  await expect(video).toHaveAttribute("src", `./samples/play/${loop?.file}.mp4`);
  await expect
    .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0.2);
  expect(refused).toEqual([]);
});

test("a sample that is a video plays on its card while the pointer rests on it", async ({
  page,
}) => {
  const refused: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text());
  });
  const loop = samples.items.findLast((item) => "seconds" in item);
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/demo");
  const search = page.locator(".sq-shell-search .sq-search-input");
  await search.fill(loop?.title ?? "");
  await search.press("Enter");
  const card = page.getByRole("option", { name: loop?.title ?? "" }).first();
  // It stands in the whole library too, and is moved from under the pointer when the search is there.
  await expect(card).toHaveAttribute("aria-setsize", "1");
  await expect(card.locator("> .sq-plays")).toBeVisible();
  expect(asked.filter((path) => path.startsWith("/samples/play/"))).toEqual([]);
  await card.hover({ position: { x: 40, y: 40 } });
  await expect(card).toHaveAttribute("data-alive", "");
  await expect
    .poll(() => page.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0.2);
  await page.mouse.move(2, 2);
  await expect(page.locator("video")).toHaveCount(0);
  expect(refused).toEqual([]);
});

test("one of the demo's boards has a video, which plays there while the pointer rests on it", async ({
  page,
}) => {
  const loops = new Set(samples.items.flatMap((item) => ("seconds" in item ? [item.file] : [])));
  const [board, file] = samples.boards
    .flatMap((b) => b.blocks.flatMap((block) => block.pictures.map((file) => [b.name, file])))
    .find(([, file]) => loops.has(file ?? "")) ?? ["no board", "no video"];
  await page.goto("/demo");
  await page.getByRole("link", { name: "Boards", exact: true }).click();
  await page
    .getByText(board ?? "", { exact: true })
    .last()
    .dblclick();
  const open = page.locator(".sq-board-host > .sq-board");
  const thing = open.locator(`.sq-node:has(img[src*="/${file}."])`);
  await expect(thing).toBeVisible();
  // Until the board has come to rest nothing on it is pointed at.
  await expect(async () => {
    await page.mouse.move(2, 2);
    await thing.hover();
    await expect(thing.locator("video[data-loaded]")).toBeVisible({ timeout: 2_000 });
  }).toPass();
  const time = () => page.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime);
  await expect.poll(time).toBeGreaterThan(0.2);
});

test("the demo opens with small cards when it is asked to", async ({ page }) => {
  const wide = async (address: string) => {
    await page.goto(address);
    const card = page.locator("[role='option']").first();
    await expect(card).toBeVisible();
    return (await card.boundingBox())?.width ?? 0;
  };
  expect(await wide("/demo?cards=small")).toBeLessThan(await wide("/demo"));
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
  const search = page.locator(".sq-shell-search .sq-search-input");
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
  const titles = samples.items.map((item) => item.title);
  const longest = titles.sort((a, b) => b.length - a.length)[0] ?? "";
  const holding = readdirSync(assets).filter((f) =>
    readFileSync(join(assets, f), "utf8").includes(longest),
  );
  expect(holding).toEqual([expect.stringMatching(/^mock-worker-.*\.js$/)]);
});

test("the built site ships no generated sample art", async ({ request }) => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  expect(readdirSync(dist)).not.toContain("sample-art");
  const res = await request.get("/sample-art/0.png");
  expect(res.headers()["content-type"] ?? "").not.toContain("image/png");
});
