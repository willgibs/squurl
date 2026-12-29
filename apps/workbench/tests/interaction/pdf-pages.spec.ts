import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A saved PDF read page by page (PdfPages.stories.tsx), in WebKit and Chromium: the keys, a scroll
// that comes to rest on a page, looking closer, what is asked of the host and when, a PDF found by
// its words, and the ones that are not read: one page, a password, one not counted.

const sign = (p: Page) => p.locator(".sq-focus-pages > span");
const onPage = async (p: Page) => Number((await sign(p).textContent())?.split(" ")[1]);
const strip = (p: Page) => p.locator(".sq-pdf");
const shown = (p: Page) => p.locator(".sq-pdf-page[data-shown]");
const counter = (p: Page) => p.locator(".sq-focus-count");
const card = (p: Page, title: string) =>
  p.locator(`.sq-grid [role="option"][aria-label*="${title}"]`).first();
const asks = (p: Page) => p.evaluate(() => window.__pdfAsks ?? []);
const forget = (p: Page) =>
  p.evaluate(() => {
    window.__pdfAsks = [];
  });

async function open(page: Page, title: string) {
  await openStory(page, "app-pdf-pages--library");
  await card(page, title).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
}
async function read(page: Page, title = "Orchard Press") {
  await open(page, title);
  await expect(strip(page)).toHaveAttribute("data-up", "true");
}
/** The page shown stands whole in the stage, its own picture drawn. */
async function atRest(page: Page, n: number, of = 12) {
  await expect(sign(page)).toHaveText(`Page ${n} of ${of}`);
  await expect(shown(page)).toHaveAttribute("data-page", String(n));
  await expect.poll(async () => Math.round((await shown(page).boundingBox())?.y ?? 0)).toBe(64);
  await expect(shown(page).locator(":scope > div:first-of-type > img")).toBeAttached();
}

test("down goes deeper into a save, across goes to the next one", async ({ page }) => {
  await read(page);
  await atRest(page, 1);
  const at = await counter(page).textContent();
  await page.keyboard.press("ArrowDown");
  await atRest(page, 2);
  await page.keyboard.press("PageDown");
  await atRest(page, 3);
  await page.keyboard.press("ArrowUp");
  await atRest(page, 2);
  await page.keyboard.press("End");
  await atRest(page, 12);
  await expect(shown(page)).toHaveAttribute(
    "aria-label",
    "Page 12 of 12, Orchard Press brand book",
  );
  // The last page is the end: nothing slips into the next save.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("PageDown");
  await atRest(page, 12);
  expect(await counter(page).textContent()).toBe(at);
  await page.keyboard.press("Home");
  await atRest(page, 1);
  await page.keyboard.press("ArrowUp");
  await atRest(page, 1);
  expect(await counter(page).textContent()).toBe(at);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(counter(page)).not.toHaveText(at ?? "");
  await page.keyboard.press("k");
  await expect(counter(page)).toHaveText(at ?? "");
  await atRest(page, 1);
});

test("a scroll at Fit comes to rest on a whole page", async ({ page }) => {
  await read(page);
  await page.mouse.move(400, 400);
  for (const by of [420, 500, 610]) {
    const from = await onPage(page);
    await page.mouse.wheel(0, by);
    await expect(sign(page)).toHaveText(`Page ${from + 1} of 12`);
    await atRest(page, from + 1);
  }
});

/** The strip has not moved for longer than any snap takes to begin. */
async function still(page: Page): Promise<void> {
  await strip(page).evaluate(async (el) => {
    let [top, since] = [el.scrollTop, performance.now()];
    while (performance.now() - since < 400) {
      await new Promise(requestAnimationFrame);
      if (el.scrollTop !== top) [top, since] = [el.scrollTop, performance.now()];
    }
  });
}

/** Every frame of the page takes this long, as on a Mac that has much else to do. */
async function busy(page: Page, ms: number): Promise<void> {
  await page.addInitScript((long) => {
    const work = () => {
      const from = performance.now();
      while (performance.now() - from < long);
      requestAnimationFrame(work);
    };
    requestAnimationFrame(work);
  }, ms);
}

for (const ms of [0, 40])
  test(`one push of a wheel turns one page, however far it goes, and so do three${ms ? ", on a busy Mac too" : ""}`, async ({
    page,
    browserName,
  }) => {
    test.skip(ms > 0 && browserName === "chromium");
    if (ms > 0) {
      test.slow();
      await busy(page, ms);
    }
    // A page is 684 px on: 700 ends just past the next one's own place, and 2000 nearly three pages on.
    // Chromium brings that one in many small steps, as it does a drag.
    for (const by of browserName === "chromium"
      ? [420, 610, 700, 800]
      : [420, 610, 700, 800, 2000]) {
      // The first push after it opened: the page that comes into view is laid out under the scroll.
      await read(page);
      await atRest(page, 1);
      await page.mouse.move(400, 400);
      await page.mouse.wheel(0, by);
      await still(page);
      await atRest(page, 2);
    }
    // The next one comes while the page of the last still glides in.
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 500);
      await page.waitForTimeout(200);
    }
    await still(page);
    await atRest(page, 5);
  });

test("where one push had gone, told once more after it was answered, turns no other page", async ({
  page,
  browserName,
}) => {
  // Chromium brings a push in many small steps, and tells of each once.
  test.skip(browserName === "chromium");
  await read(page);
  await atRest(page, 1);
  await strip(page).evaluate((el) => {
    const far = () => {
      if (el.style.scrollSnapType !== "none") return;
      el.removeEventListener("scroll", far);
      el.scrollTop = 2000;
    };
    el.addEventListener("scroll", far);
  });
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 2000);
  await still(page);
  await atRest(page, 2);
  // The next push is one again.
  await page.mouse.wheel(0, 2000);
  await still(page);
  await atRest(page, 3);
});

/** Two fingers on a trackpad: many small pushes, and after a flick ever smaller ones. They come at the
 * fingers' own pace: a page that is busy gets several at once, and never keeps the next one waiting. */
async function pushes(page: Page, many: readonly number[], held = -1): Promise<number> {
  const taken: Promise<void>[] = [];
  for (const [i, by] of many.entries()) {
    taken.push(page.mouse.wheel(0, by));
    await page.waitForTimeout(i === held ? 300 : 12);
  }
  await Promise.all(taken);
  await still(page);
  return many.reduce((sum, by) => sum + by, 0);
}
const FLICK = [5, 18, 35, 50, 50, 44, 39, 34, 30, 26, 23, 20, 18, 16, 14, 12, 11, 9, 8, 7, 6, 5, 4];
const DRAG = Array.from({ length: 60 }, () => 8);
const LONG = Array.from({ length: 125 }, () => 16);

test("a flick turns one page, a slow drag past the middle too, and a long one several", async ({
  page,
  browserName,
}) => {
  // Chromium takes each small push for one of its own and goes back after it. Only the app draws the
  // pages of a PDF, in WebKit.
  test.skip(browserName === "chromium");
  await read(page);
  await atRest(page, 1);
  await page.mouse.move(400, 400);
  await pushes(page, FLICK);
  await atRest(page, 2);
  await pushes(page, DRAG);
  await atRest(page, 3);
  // One that falters once, so that the strip sets out for the page before the rest of it comes. The rest
  // is a push of its own if it finds the strip still on its way: one page or two, and a whole one.
  await pushes(page, FLICK, 5);
  const two = await onPage(page);
  expect([4, 5]).toContain(two);
  await atRest(page, two);
  // And a long one several: 2000 px are nearly three pages. How many is not said: where the pushes
  // falter, WebKit takes what comes after for another one.
  await pushes(page, LONG);
  const on = await onPage(page);
  expect(on).toBeGreaterThanOrEqual(two + 2);
  await atRest(page, on);
});

test("zoomed in, two fingers move the page by just as much as they do", async ({ page }) => {
  await read(page);
  await page.keyboard.press("Meta+=");
  await page.keyboard.press("Meta+=");
  await still(page);
  await page.mouse.move(400, 400);
  const top = () => strip(page).evaluate((el) => el.scrollTop);
  for (const many of [DRAG, FLICK]) {
    const from = await top();
    const by = await pushes(page, many);
    expect(Math.round((await top()) - from)).toBe(by);
  }
});

test("zoomed in, a scroll and the keys run on into the next page", async ({ page }) => {
  await read(page);
  const fit = (await shown(page).boundingBox())?.width ?? 0;
  await page.keyboard.press("Meta+=");
  await expect.poll(async () => (await shown(page).boundingBox())?.width).toBeGreaterThan(fit + 50);
  const width = (await shown(page).boundingBox())?.width;
  await page.mouse.move(400, 400);
  const top = () => strip(page).evaluate((el) => el.scrollTop);
  const from = await top();
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 400);
  // Chromium brings a wheel's scroll on its way in steps.
  await expect.poll(top).toBeCloseTo(from + 1200, 0);
  await expect(sign(page)).toHaveText("Page 2 of 12");
  expect((await shown(page).boundingBox())?.width).toBeCloseTo(width ?? 0, 0);
  const y = (await shown(page).boundingBox())?.y ?? 0;
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await shown(page).boundingBox())?.y).toBeCloseTo(y - 80, 0);
  await page.keyboard.press("PageDown");
  await expect(sign(page)).toHaveText("Page 3 of 12");
  // Escape goes back to Fit, on the page looked at.
  await page.keyboard.press("Escape");
  await atRest(page, 3);
});

test("looked at closely, only the part on screen is asked for, once nothing moves", async ({
  page,
}) => {
  await read(page);
  await atRest(page, 1);
  await forget(page);
  // At once, so that nothing rests between two steps however busy the machine is.
  await page.evaluate(() => {
    for (const key of ["1", "=", "=", "=", "=", "="])
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true }),
      );
  });
  const part = shown(page).locator(":scope > div:nth-of-type(2) > img");
  await expect(part).toBeAttached();
  const close = (await asks(page)).filter((a) => a.includes(" z"));
  expect(close.length).toBeLessThanOrEqual(2);
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const dpr = await page.evaluate(() => devicePixelRatio);
  for (const ask of close) {
    const [, , , w, h] = (ask.split(" z")[1] ?? "").split(".").map(Number);
    expect(w).toBeLessThanOrEqual(size.width * dpr + 128);
    expect(h).toBeLessThanOrEqual(size.height * dpr + 128);
  }
  // One screen pixel for each of its own.
  const own = await part.evaluate((i: HTMLImageElement) => i.naturalWidth);
  expect((await part.boundingBox())?.width).toBeCloseTo(own / dpr, 0);
});

test("nine hundred pages ask for no more than is near", async ({ page }) => {
  await read(page, "Winter catalog");
  await atRest(page, 1, 900);
  await expect.poll(async () => (await asks(page)).map((a) => a.split(" ")[0])).toEqual(["1", "2"]);
  await page.keyboard.press("End");
  await atRest(page, 900, 900);
  await forget(page);
  await page.evaluate(async () => {
    for (let i = 0; i < 60; i++) {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, repeat: i > 0 }),
      );
      await new Promise(requestAnimationFrame);
    }
  });
  await atRest(page, 840, 900);
  expect(await page.locator(".sq-pdf-page").count()).toBeLessThanOrEqual(5);
  // Never a page's picture in another's place.
  for (const el of await page.locator(".sq-pdf-page").all()) {
    const n = await el.getAttribute("data-page");
    for (const img of await el.locator("div > img").all())
      expect(decodeURIComponent((await img.getAttribute("src")) ?? "")).toContain(`>${n}</text>`);
  }
});

test("each page has its own Fit, and the sign goes with the other controls", async ({ page }) => {
  await read(page, "Harbor deck");
  await page.keyboard.press("PageDown");
  await expect(sign(page)).toHaveText("Page 2 of 5");
  await page.keyboard.press("PageDown");
  await atRest(page, 3, 5);
  await page.keyboard.press("End");
  // A page of 298 by 420 points fills the stage all the same.
  await atRest(page, 5, 5);
  // (less 64 at its top and 48 at its foot).
  const room = (page.viewportSize()?.height ?? 0) - 112;
  expect((await shown(page).boundingBox())?.height).toBe(room);
  const controls = page.locator(".sq-focus-controls");
  await expect(controls).toHaveAttribute("data-idle", "true", { timeout: 6000 });
  await page.keyboard.press("ArrowUp");
  await expect(controls).not.toHaveAttribute("data-idle", "true");
  await page.getByRole("button", { name: "Next Page" }).dispatchEvent("click");
  await atRest(page, 5, 5);
});

test("closed on a later page, the first page's picture goes back to the card", async ({ page }) => {
  await read(page);
  await page.keyboard.press("End");
  await atRest(page, 12);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).not.toHaveAttribute("data-away", "");
  await expect(page.locator(".sq-morph > .sq-pdf-page")).toHaveCount(0);
  await expect(card(page, "Orchard Press")).toBeFocused();
});

test("found by its words, the card names the page and it opens there", async ({ page }) => {
  await openStory(page, "app-pdf-pages--library");
  await page.keyboard.press("Meta+f");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("kelp");
  const found = card(page, "Orchard Press");
  await expect(found.locator(".sq-card-source")).toContainText("Page 9 ·");
  await expect(found.locator("mark")).toHaveText("kelp");
  await expect(found).toHaveAttribute("aria-description", /^Page 9: “.*kelp.*”$/);
  await found.dblclick();
  await expect(strip(page)).toHaveAttribute("data-up", "true");
  await atRest(page, 9);
});

test("the sign moves neither the counter nor the zoom, however long its numbers", async ({
  page,
}) => {
  await openStory(page, "app-pdf-pages--library&args=items:50000");
  await card(page, "Winter catalog").focus();
  await page.keyboard.press("Enter");
  await expect(strip(page)).toHaveAttribute("data-up", "true");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await expect(sign(page)).toHaveText("Page 899 of 900");
  await expect(counter(page)).toHaveText(/ of \d\d,\d{3}$/);
  const box = async (of: string) => {
    const b = await page.locator(of).boundingBox();
    if (!b) throw new Error(`no ${of}`);
    return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
  };
  // In the Mac app the counter starts after the window's buttons.
  for (const inApp of [false, true]) {
    await page.evaluate((on) => {
      document.querySelector(".sq-shell")?.toggleAttribute("data-window-controls", on);
    }, inApp);
    for (const width of [720, 832, 900, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      for (const zoom of ["Meta+0", "Meta+="]) {
        await page.keyboard.press(zoom);
        await page.mouse.move(300, 300 + width / 100);
        await expect(async () => {
          const [a, b, c] = [
            await box(".sq-focus-counter"),
            await box(".sq-focus-pages"),
            await box(".sq-focus-zoom"),
          ];
          expect(b.left >= a.right || b.top >= a.bottom).toBe(true);
          expect(b.right <= c.left || b.top >= c.bottom).toBe(true);
        }).toPass({ timeout: 3000 });
      }
    }
  }
});

test("opened from a board it is read the same, and goes back to the board", async ({ page }) => {
  await openStory(page, "app-pdf-pages--on-a-board");
  await page.getByRole("link", { name: /^Orchard, 2 things/ }).click();
  const node = page.locator(".sq-board-page:not([data-leaving])").locator(".sq-node--item").first();
  await node.dblclick();
  await expect(strip(page)).toHaveAttribute("data-up", "true");
  await page.keyboard.press("ArrowDown");
  await atRest(page, 2);
  await page.keyboard.press("ArrowRight");
  await expect(counter(page)).toHaveText("2 of 2");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(node).toBeVisible();
});

test("a PDF of one page keeps the keys it has, and shows no sign", async ({ page }) => {
  await read(page, "Single sheet");
  await expect(sign(page)).toHaveCount(0);
  const at = await counter(page).textContent();
  await page.keyboard.press("ArrowRight");
  await expect(counter(page)).not.toHaveText(at ?? "");
});

test("a password is said, and one not counted is shown as before", async ({ page }) => {
  await open(page, "Sealed contract");
  await expect(page.getByText("This PDF opens with a password")).toBeVisible();
  await expect(page.locator(".sq-focus-page-verbs button").first()).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  await open(page, "Uncounted report");
  await expect(page.locator(".sq-morph-image")).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  await expect(sign(page)).toHaveCount(0);
  // As every picture: never larger than its own size.
  expect((await page.locator(".sq-morph-image").boundingBox())?.width).toBeLessThanOrEqual(612);
});

test("one that does not open is tried once for each opening, whatever changes", async ({
  page,
}) => {
  await open(page, "Broken leaflet");
  const opened = () => page.evaluate(() => window.__pdfOpened);
  await expect.poll(opened).toBe(1);
  // Its first page's picture stays, with why there is no more and the way to it.
  await expect(sign(page)).toHaveCount(0);
  const panel = page.locator(".sq-focus-failed");
  await expect(panel).toContainText("This PDF cannot be opened here.");
  await expect(panel.getByRole("button")).toHaveText(/^Open in /);
  await page.locator(".sq-shell-inspector-title").click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("Torn leaflet");
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph")).toHaveAttribute("aria-label", /Torn leaflet/);
  expect(await opened()).toBe(1);
  await expect(strip(page)).toHaveCount(0);
  // Under its new name the story has no picture for it: the file's card says the same.
  await expect(page.locator(".sq-focus-page")).toContainText("This PDF cannot be opened here");
});

test("a picture without a preview is asked about once for each opening, and one that has it never", async ({
  page,
}) => {
  const opened = () => page.evaluate(() => window.__pdfOpened);
  // The core tries once more to make it when it is asked (`IngestWorker.makeOnceMore`).
  await open(page, "Bare picture");
  await expect.poll(opened).toBe(1);
  await page.keyboard.press("Escape");
  // Back in its place, or a Return opens nothing.
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).not.toHaveAttribute("data-away", "");
  await expect(card(page, "Bare picture")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(opened).toBe(2);
  await open(page, "Drawn picture");
  await expect(page.locator(".sq-focus-page, .sq-morph-image").first()).toBeAttached();
  await page.waitForTimeout(200);
  expect(await opened()).toBe(0);
});

test("a file replaced outside Squurl is counted and drawn anew where it is open", async ({
  page,
}) => {
  await read(page);
  await page.keyboard.press("End");
  await atRest(page, 12);
  await forget(page);
  await page.evaluate(() => window.__pdfReplace?.());
  await expect(sign(page)).toHaveText("Page 4 of 4");
  const box = async () => (await shown(page).boundingBox()) ?? { width: 0, height: 1 };
  await expect
    .poll(async () => (await box()).width / (await box()).height)
    .toBeCloseTo(792 / 612, 1);
  await expect.poll(async () => (await asks(page)).some((a) => a.startsWith("4 w"))).toBe(true);
});

test("one opened while it is being added is read as soon as it can be", async ({ page }) => {
  await open(page, "Arriving zine");
  await expect(page.locator(".sq-focus-page[data-kind='file']")).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  await page.evaluate(() => window.__pdfArrive?.());
  await expect(strip(page)).toHaveAttribute("data-up", "true");
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await atRest(page, 2, 6);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("the card stands on the edges of more pages, which take no room", async ({ page }) => {
  await openStory(page, "app-pdf-pages--library");
  await expect(card(page, "Orchard Press").locator(".sq-grid-pages")).toHaveCount(1);
  await expect(card(page, "Single sheet").locator(".sq-grid-pages")).toHaveCount(0);
  await card(page, "Orchard Press").hover();
  await expect(card(page, "Orchard Press").locator(".sq-grid-caption")).toHaveText("12 pages");
});

const field = (p: Page) => p.getByRole("textbox", { name: /^Go to Page/ });
const signButton = (p: Page) => p.getByRole("button", { name: /, Go to Page$/ });

test("the sign pressed takes a page's number, and Return goes there", async ({ page }) => {
  await read(page, "Winter catalog");
  await atRest(page, 1, 900);
  await forget(page);
  await signButton(page).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAccessibleName("Go to Page, 1 to 900");
  // The page's own number is there to be typed over, and only digits are.
  await expect(field(page)).toHaveValue("1");
  await page.keyboard.type("6a4,0");
  await expect(field(page)).toHaveValue("640");
  await page.keyboard.press("Enter");
  await atRest(page, 640, 900);
  await expect(field(page)).toHaveCount(0);
  // It is there at once: nothing on the way was drawn or asked for.
  const near = [639, 640, 641].map(String);
  for (const ask of await asks(page)) expect(["1", "2", ...near]).toContain(ask.split(" ")[0]);
  // The keys are the view's again.
  await page.keyboard.press("ArrowDown");
  await atRest(page, 641, 900);
  // Too large a number is the last page, and none the first.
  for (const [typed, n] of [
    ["1000", 900],
    ["0", 1],
  ] as const) {
    await signButton(page).click();
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
    await atRest(page, n, 900);
  }
});

test("Escape, an empty field and leaving it change nothing", async ({ page }) => {
  await read(page);
  await page.keyboard.press("ArrowDown");
  await atRest(page, 2);
  const typed = async (keys: string, end: () => Promise<unknown>) => {
    await signButton(page).click();
    await expect(field(page)).toBeFocused();
    await page.keyboard.type(keys);
    await end();
    await expect(field(page)).toHaveCount(0);
    await atRest(page, 2);
    await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  };
  await typed("9", () => page.keyboard.press("Escape"));
  await typed("9", () => page.keyboard.press("Tab"));
  await typed("9", async () => {
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
  });
  // The view's own Escape is the next one.
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Option Command G opens it from anywhere in the view, and the focus goes back", async ({
  page,
}) => {
  await read(page);
  await page.keyboard.press("Alt+Meta+g");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await atRest(page, 7);
  await expect(page.locator(".sq-morph")).toBeFocused();
  // From a field of the Inspector, which keeps what is typed in it.
  const title = page.locator(".sq-shell-inspector-title");
  await title.click();
  await page.keyboard.press("Alt+Meta+g");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await atRest(page, 3);
  await expect(title).toBeFocused();
  // By keyboard on the sign itself, held or not, the focus stays with it.
  await signButton(page).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(signButton(page)).toBeFocused();
  await atRest(page, 3);
});

test("Go to Page is in the menu bar and the palette while there are pages to go to", async ({
  page,
}) => {
  const can = () => page.evaluate(() => window.__pdfMenu?.can("focus.page"));
  const choose = () => page.evaluate(() => window.__pdfMenu?.choose("focus.page"));
  await open(page, "Single sheet");
  await expect(page.locator(".sq-focus-counter")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__pdfMenu?.can("focus.inspector"))).toBe(true);
  expect(await can()).toBe(false);
  await read(page);
  await expect.poll(can).toBe(true);
  await choose();
  await expect(field(page)).toBeFocused();
  // Chosen once more, it is still open, with its number there to be typed over.
  await choose();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await atRest(page, 5);
  await expect(page.locator(".sq-morph")).toBeFocused();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("go to page");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await atRest(page, 8);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect.poll(can).toBe(false);
});

test("a page that does not draw says so, and the others are read", async ({ page }) => {
  const failed = shown(page).locator(".sq-pdf-failed");
  await read(page, "Torn pamphlet");
  await atRest(page, 1, 4);
  await expect(page.locator(".sq-pdf-failed")).toHaveCount(1);
  await expect(failed).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(sign(page)).toHaveText("Page 2 of 4");
  await expect(failed).toHaveText("This page cannot be shown here");
  await expect(shown(page)).toHaveAccessibleName(
    "Page 2 of 4, Torn pamphlet. This page cannot be shown here",
  );
  // Looked at closely it says the same at once, and the pages after it come.
  await page.keyboard.press("Meta+=");
  await expect(failed).toBeAttached();
  await page.keyboard.press("Meta+0");
  await page.keyboard.press("ArrowDown");
  await atRest(page, 3, 4);
  await expect(failed).toHaveCount(0);
});

test("a card without its picture yet leaves nothing broken under the first page", async ({
  page,
}) => {
  const cover = shown(page).locator(":scope > img");
  await read(page, "Bare pamphlet");
  await expect(sign(page)).toHaveText("Page 1 of 3");
  await expect(cover).toHaveCount(0);
  // Nor does it stand for a page that does not draw.
  await expect(shown(page).locator(".sq-pdf-failed")).toHaveText("This page cannot be shown here");
  await page.keyboard.press("ArrowDown");
  await atRest(page, 2, 3);
  // A card's picture that is there stays, and the page needs no words.
  await read(page);
  await expect(cover).toHaveCount(1);
});

test("a page that is late is asked for again, and nothing is said of it", async ({ page }) => {
  let asked = 0;
  await page.route("**/torn/2.svg", async (route) => {
    asked += 1;
    if (asked < 3) return route.fulfill({ status: 503, body: "" });
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="612" height="792"/>',
    });
  });
  const said: number[] = [];
  await read(page, "Torn pamphlet");
  await page.keyboard.press("ArrowDown");
  await expect(sign(page)).toHaveText("Page 2 of 4");
  await expect(async () => {
    said.push(await shown(page).locator(".sq-pdf-failed").count());
    await expect(shown(page).locator(":scope > div:first-of-type > img")).toBeAttached({
      timeout: 1,
    });
  }).toPass({ intervals: [50] });
  expect(asked).toBe(3);
  expect(Math.max(...said)).toBe(0);
  await expect(shown(page).locator(".sq-pdf-failed")).toHaveCount(0);
});

test("zoomed in, the page gone to is as large", async ({ page }) => {
  await read(page);
  await page.keyboard.press("Meta+=");
  await page.keyboard.press("Meta+=");
  await expect(page.locator(".sq-pdf[data-stops]")).toHaveCount(0);
  const width = async () => Math.round((await shown(page).boundingBox())?.width ?? 0);
  const was = await width();
  await page.keyboard.press("Alt+Meta+g");
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect(sign(page)).toHaveText("Page 9 of 12");
  expect(await width()).toBe(was);
});

test("pressed, the sign stays where it is at every width", async ({ page }) => {
  await read(page, "Winter catalog");
  await atRest(page, 1, 900);
  const at = () => page.locator(".sq-focus-pages").boundingBox();
  for (let width = 720; width <= 1000; width += 20) {
    await page.setViewportSize({ width, height: 700 });
    const [was, zoom] = [await at(), await page.locator(".sq-focus-zoom").boundingBox()];
    await signButton(page).click();
    await expect(field(page)).toBeFocused();
    const is = await at();
    expect([is?.x, is?.y, is?.height]).toEqual([was?.x, was?.y, was?.height]);
    const [right, top] = [(is?.x ?? 0) + (is?.width ?? 0), is?.y ?? 0];
    const clear = right <= (zoom?.x ?? 0) || top >= (zoom?.y ?? 0) + (zoom?.height ?? 0);
    expect(clear, `at ${width}`).toBe(true);
    await page.keyboard.press("Escape");
  }
});
