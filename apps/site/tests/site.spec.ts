// The site's engineering promises, in Chromium and WebKit, against the built output.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  type Browser,
  type BrowserContext,
  devices,
  expect,
  type Frame,
  type Page,
  test,
} from "@playwright/test";
import { demoFrame, stillHand, tabKey, yours } from "./live.ts";
import { fixturePort } from "./port.ts";
import { seen } from "./seen.ts";

const ROUTES = [
  "/",
  "/privacy",
  "/agents",
  "/iphone",
  "/work",
  "/guides",
  "/download",
  "/changes",
] as const;
const SECTIONS = [
  "See everything at once.",
  "Find it by whatever you remember.",
  "Save it now. Place it later.",
  "Lay it out on a board.",
  "An agent gets the picture, and what you saw in it.",
  "Questions",
  "Start with one picture.",
];

/** Every request the context makes (pages, frames, workers), with whether the page had loaded. */
function track(context: BrowserContext, page?: Page) {
  const urls: string[] = [];
  const beforeLoad: string[] = [];
  let loaded = false;
  page?.on("load", () => {
    loaded = true;
  });
  context.on("request", (r) => {
    urls.push(r.url());
    if (!loaded) beforeLoad.push(r.url());
  });
  return { urls, beforeLoad };
}

const isDemo = (url: string) => /\/demo(?:$|\?)|\/assets\/demo-|\/assets\/mock-worker-/.test(url);

function expectSameOrigin(urls: readonly string[], base: string) {
  const origin = new URL(base).origin;
  const foreign = urls.filter((u) => !u.startsWith(`${origin}/`) && !u.startsWith("blob:"));
  expect(foreign, "requests to another origin").toEqual([]);
}

const gridScroll = (frame: Frame) =>
  frame.evaluate(() => document.querySelector(".sq-grid")?.scrollTop ?? -1);

const optionLabels = (frame: Frame) =>
  frame.evaluate(() =>
    [...document.querySelectorAll("[role='option']")].map((e) => e.getAttribute("aria-label")),
  );

test("content is real HTML and reads with JavaScript off", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const { urls } = track(context, page);
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Keep what catches your eye.");
  for (const title of SECTIONS) {
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
  }
  await expect(page.locator("#live .still")).toBeVisible();
  // Every picture has its place, and what needs the script is not offered.
  await expect(page.locator("#grid img").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Try It Here" })).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(urls.filter(isDemo)).toEqual([]);

  for (const route of ROUTES.slice(1)) {
    const res = await page.goto(route);
    expect(res?.status(), route).toBe(200);
    await expect(page.locator("h1")).toBeVisible();
  }
  await page.goto("/download");
  await expect(page.locator("main")).toContainText("not out yet");
  // Not out yet: nothing to download but the picture of the steps.
  await expect(page.locator("main a[href$='.dmg']")).toHaveCount(0);
  expect(
    await page
      .locator("main a[download]")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href"))),
  ).toEqual(["/first-open/opening-squurl-the-first-time.png"]);
  const missing = await page.goto("/no-such-page");
  expect(missing?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("Not found");
  expectSameOrigin(urls, baseURL ?? "");
  await context.close();
});

test("every page sends the security headers; only this origin may frame the demo", async ({
  request,
}) => {
  for (const route of [...ROUTES, "/no-such-page"]) {
    const res = await request.get(route);
    const h = res.headers();
    expect(h["content-security-policy"], route).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], route).not.toContain("unsafe-inline");
    expect(h["x-content-type-options"], route).toBe("nosniff");
    expect(h["referrer-policy"], route).toBe("no-referrer");
    expect(h["x-frame-options"], route).toBe("DENY");
    expect(await res.text(), `${route} has no inline script`).not.toMatch(/<script(?![^>]*\bsrc=)/);
  }
  const demo = (await request.get("/demo")).headers();
  expect(demo["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect(demo["x-frame-options"]).toBe("SAMEORIGIN");
  expect((await request.get("/_headers")).status()).toBe(404);
});

test("every page links the favicons and the touch icon, each served as a PNG", async ({
  request,
}) => {
  const icons = ["/favicon-16.png", "/favicon-32.png", "/apple-touch-icon.png"];
  for (const route of [...ROUTES, "/demo", "/no-such-page"]) {
    const html = await (await request.get(route)).text();
    expect(html, route).toContain(
      '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png" />',
    );
    expect(html, route).toContain(
      '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />',
    );
    expect(html, route).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
  }
  for (const icon of icons) {
    const res = await request.get(icon);
    expect(res.status(), icon).toBe(200);
    expect(res.headers()["content-type"], icon).toBe("image/png");
  }
});

test.describe("the live app", () => {
  test.use(stillHand);

  test("the demo loads after the page, replaces the still in place and is interactive", async ({
    page,
    context,
    baseURL,
  }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const { urls, beforeLoad } = track(context, page);
    await page.goto("/");
    const before = await page.locator("#live").boundingBox();
    await expect(page.locator("#live .still")).toBeVisible();

    const frame = await demoFrame(page);
    expect(beforeLoad.filter(isDemo), "demo requested before the page loaded").toEqual([]);
    expect(await page.locator("#live").boundingBox()).toEqual(before);
    await expect(frame.locator("[role='option']").first()).toBeVisible();

    const shifts = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift")) return done(0);
          let sum = 0;
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) sum += (e as unknown as { value: number }).value;
          }).observe({ type: "layout-shift", buffered: true });
          setTimeout(() => done(sum), 500);
        }),
    );
    expect(shifts, "cumulative layout shift").toBe(0);

    // Choosing to use it: the wheel then scrolls the grid, not the page.
    await page.locator("#live .take").click();
    const box = (await page.locator("#live").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const pageY = await page.evaluate(() => scrollY);
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => gridScroll(frame)).toBeGreaterThan(0);
    expect(await page.evaluate(() => scrollY)).toBe(pageY);

    // Open a card.
    await frame.locator("[role='option']").nth(1).dblclick();
    await expect(frame.locator("aside[aria-label='Inspector']")).toBeVisible();

    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    expectSameOrigin(urls, baseURL ?? "");
  });

  test("the page's keys, scrolling and text selection are never taken by the demo", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const box = (await page.locator("#live").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

    // The wheel over the window, before the visitor chooses to use it, scrolls the page.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    expect(await gridScroll(frame)).toBe(0);
    await page.evaluate(() => scrollTo(0, 0));

    // Text on the page selects as text.
    await page.locator(".hero .lede").click({ clickCount: 3 });
    expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
      "find them again",
    );

    // The app's shortcuts and typing stay with the page.
    await page.locator("h1").click();
    for (const key of [
      "ControlOrMeta+k",
      "ControlOrMeta+f",
      "ControlOrMeta+z",
      "ControlOrMeta+a",
    ]) {
      await page.keyboard.press(key);
    }
    expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("Save it now");
    await page.keyboard.type("poster");
    for (const key of ["ArrowRight", "Enter", "Delete", "ArrowDown", "PageDown"]) {
      await page.keyboard.press(key);
    }
    const inside = await frame.evaluate(() => ({
      focused: document.hasFocus(),
      // Only live options count: the palette stays mounted while closed (inert), its first result
      // selected. A Cmd+K that reached the app would open it and count here.
      selected: [...document.querySelectorAll("[role='option'][aria-selected='true']")].filter(
        (o) => o.closest("[inert], [hidden]") === null,
      ).length,
      inspector: document.querySelectorAll("aside[aria-label='Inspector']").length,
      typed: [...document.querySelectorAll("input")].map((i) => i.value).join(""),
    }));
    expect(inside).toEqual({ focused: false, selected: 0, inspector: 0, typed: "" });

    // The page's own keyboard scrolling still works (it may animate, so poll).
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.keyboard.press("PageDown");
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  });

  test("the demo keeps nothing between visits", async ({ page }) => {
    await page.goto("/");
    let frame = await demoFrame(page);
    await expect(frame.locator("[role='option']").first()).toBeVisible();
    const seeded = await optionLabels(frame);

    await page.locator("#live .take").click();
    await frame.locator("[role='option']").first().click();
    await page.keyboard.press("Delete");
    await expect.poll(() => optionLabels(frame)).not.toEqual(seeded);
    const stored = await frame.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      idb: "databases" in indexedDB ? (await indexedDB.databases()).length : 0,
      caches: "caches" in self ? (await caches.keys()).length : 0,
      cookies: document.cookie,
    }));
    expect(stored).toEqual({ local: 0, session: 0, idb: 0, caches: 0, cookies: "" });

    await page.reload();
    frame = await demoFrame(page);
    await expect(frame.locator("[role='option']").first()).toBeVisible();
    await expect.poll(() => optionLabels(frame)).toEqual(seeded);
  });
});

for (const [name, options] of [
  ["a phone", devices["iPhone 13"]],
  ["a narrow window", { viewport: { width: 600, height: 900 } }],
] as const) {
  test(`${name} gets the still and never requests the demo`, async ({ browser, baseURL }) => {
    const { defaultBrowserType: _, ...use } = { defaultBrowserType: "", ...options };
    const context = await browser.newContext(use);
    const page = await context.newPage();
    await page.addInitScript(() => {
      const shared: unknown[] = [];
      Object.assign(window, { __shared: shared });
      Object.defineProperty(navigator, "share", {
        value: async (data: unknown) => void shared.push(data),
      });
    });
    const { urls } = track(context, page);
    await page.goto("/");
    await page.locator("#live").scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    expect(urls.filter(isDemo)).toEqual([]);
    await expect(page.locator("iframe")).toHaveCount(0);
    const still = page.locator("#live .still");
    await expect(still).toBeVisible();
    expect(await still.evaluate((i) => (i as HTMLImageElement).currentSrc)).toContain("/phone-");
    // The page is offered for later, not a download that is of no use here.
    await expect(page.getByRole("link", { name: "Download for Mac" })).toHaveCount(0);

    const send = page.getByRole("button", { name: "Send This Page to Your Mac" }).first();
    await expect(send).toBeVisible();
    await send.click();
    const shared = await page.evaluate(
      () => (window as unknown as { __shared: unknown[] }).__shared,
    );
    expect(shared).toEqual([{ title: await page.title(), url: `${baseURL}/` }]);
    expectSameOrigin(urls, baseURL ?? "");
    await context.close();
  });
}

test("without Web Share, the phone action copies the link", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "share", { value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => void copied.push(t) },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Send This Page to Your Mac" }).first().click();
  await expect(page.getByRole("button", { name: "Link Copied" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(
    [`${baseURL}/`],
  );
  await context.close();
});

/** The page's ground, which fills a window longer than the page as well. */
const ground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

test("every page follows the visitor's appearance, without a script", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark", javaScriptEnabled: false });
  const page = await context.newPage();
  for (const route of [...ROUTES, "/no-such-page"]) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(route);
    expect(await ground(page), `${route} by night`).toBe("rgb(11, 11, 12)");
    await page.emulateMedia({ colorScheme: "light" });
    expect(await ground(page), `${route} by day`).toBe("rgb(251, 251, 250)");
    // The browser's own parts, its scroll bar and the ground before the first paint, go with it.
    await expect(page.locator("meta[name='color-scheme']")).toHaveAttribute(
      "content",
      "light dark",
    );
  }
  await context.close();
});

test("with Reduce Transparency nothing on the page can be seen through", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "WebKit has no such setting for a page");
  await page.goto("/");
  /** How much of each pane covers what lies behind it: the page's own, and the app's in its parts. */
  const panes = ".follow, .card, .sheet, .menu, .part .sq-glass:not(.card *)";
  const covers = () =>
    page.locator(panes).evaluateAll((els) =>
      els.map((e) => {
        const color = getComputedStyle(e).backgroundColor;
        return [e.className, Number(/^rgba\(.*, ([\d.]+)\)$/.exec(color)?.[1] ?? 1)] as const;
      }),
    );
  for (const scheme of ["light", "dark"] as const) {
    await seen(page, scheme);
    expect((await covers()).filter(([, much]) => much < 0.9).length, scheme).toBeGreaterThan(5);
    await seen(page, scheme, "reduce");
    expect(
      (await covers()).filter(([, much]) => much < 1),
      scheme,
    ).toEqual([]);
  }
});

for (const [width, frame] of [
  [1800, 1260],
  [1440, 1260],
  [1100, 1004],
  [900, 836],
  [390, 350],
] as const) {
  test(`at ${width} everything lines up with one frame`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    for (const route of ROUTES) {
      await page.goto(route);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${route} is no wider than its window`,
      ).toBe(width);
      // The wall alone is as wide as the window (site.md §1).
      const lined =
        ".bar, main, main > section:not(.wall), .stage, .panel, .doc, .doc-block, .guide-sec, .foot";
      const edges = await page.locator(lined).evaluateAll((els) =>
        els.map((e) => {
          const { left, width } = e.getBoundingClientRect();
          return `${Math.round(left)}+${Math.round(width)}`;
        }),
      );
      expect([...new Set(edges)], route).toEqual([`${Math.round((width - frame) / 2)}+${frame}`]);
    }
    await context.close();
  });
}

test("the bar and the footer lead to the same places from every page", async ({ page }) => {
  const leads = (name: string) =>
    page
      .getByRole("navigation", { name, exact: true })
      .getByRole("link")
      .evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute("href")]));
  for (const route of [...ROUTES, "/no-such-page"]) {
    await page.goto(route);
    expect(await leads("Site"), route).toEqual([
      ["Features", route === "/" ? "#find" : "/#find"],
      ["Guides", "/guides"],
      ["Download", "/download"],
    ]);
    expect(await leads("Footer"), route).toEqual([
      ["Download", "/download"],
      ["What’s New", "/changes"],
      ["Guides", "/guides"],
      ["Agents", "/agents"],
      ["Privacy", "/privacy"],
    ]);
  }
});

test("every page says what Squurl needs in the same words", async ({ page }) => {
  for (const route of ["/", "/download"]) {
    await page.goto(route);
    await expect(page.locator("main")).toContainText(
      "Free, for Macs with Apple silicon and macOS 26 or later.",
    );
  }
  for (const route of ROUTES) {
    await page.goto(route);
    const text = (await page.locator("body").textContent()) ?? "";
    for (const [said] of text.matchAll(/.{0,40}macOS 26/g))
      expect(said, route).toMatch(/Apple silicon/);
  }
});

test("the built home names nothing 1.0 leaves out", () => {
  const html = readFileSync(fileURLToPath(new URL("../dist/index.html", import.meta.url)), "utf8");
  for (const word of [/\brediscover/i, /\bposts?\b/i, /screen[- ]?capture/i]) {
    expect(html, String(word)).not.toMatch(word);
  }
  expect(html).not.toContain("Nothing leaves");
  expect(html).not.toContain("until you empty the Trash");
});

const NARROW_PASS: [route: string, width: number][] = [
  ["/", 1024],
  ["/", 768],
  ["/agents", 1440],
  ["/agents", 390],
  ["/work", 1440],
  ["/work", 390],
  ["/iphone", 390],
  ["/privacy", 390],
];

test("no heading leaves one word alone on its last line", async ({ browser }) => {
  for (const [route, width] of NARROW_PASS) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto(route);
    const alone = await page.locator("main h1, main h2, main h3").evaluateAll((heads) =>
      heads
        .filter((h) => {
          const tops: number[] = [];
          const walk = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (const m of (n.textContent ?? "").matchAll(/\S+/g)) {
              const r = document.createRange();
              r.setStart(n, m.index ?? 0);
              r.setEnd(n, (m.index ?? 0) + m[0].length);
              const box = r.getClientRects()[0];
              if (box) tops.push(Math.round(box.top));
            }
          }
          const lines = [...new Set(tops)];
          return lines.length > 1 && tops.filter((t) => t === lines.at(-1)).length === 1;
        })
        .map((h) => h.textContent),
    );
    expect(alone, `${route} at ${width}`).toEqual([]);
    await context.close();
  }
});

test.describe("the live app, handed over and back", () => {
  test.use(stillHand);

  test("the window is handed over and back by key, and by Try It Here", async ({
    page,
    browserName,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const inside = () => frame.evaluate(() => document.hasFocus());

    // Into the window by keyboard: Tab reaches it, Return hands it over.
    const tryIt = page.getByRole("button", { name: "Try It Here" });
    const [first, last] = [tryIt.first(), tryIt.last()];
    // Between the first of them and the app stands one link, about the release.
    await first.focus();
    await page.keyboard.press(tabKey(browserName));
    await page.keyboard.press(tabKey(browserName));
    await expect(page.locator("#live .take")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(yours(page)).toHaveCount(1);
    await expect.poll(inside).toBe(true);

    // And out: Escape with nothing open gives the keyboard back to the page.
    await page.keyboard.press("Escape");
    await expect(yours(page)).toHaveCount(0);
    await expect(page.locator("#live .take")).toBeFocused();

    await first.click();
    await expect(yours(page)).toHaveCount(1);
    await expect.poll(inside).toBe(true);
    await page.keyboard.press("Escape");
    await expect(yours(page)).toHaveCount(0);

    // From the page's end it brings the app back into view as well.
    await last.scrollIntoViewIfNeeded();
    await expect(page.locator("#live")).not.toBeInViewport();
    await last.click();
    await expect(yours(page)).toHaveCount(1);
    await expect.poll(inside).toBe(true);
    await expect(page.locator("#live")).toBeInViewport({ ratio: 0.95 });
  });

  test("the app is inert until handed over; Escape closes what is open first; the pointer leaving returns the keys", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const inert = () =>
      page.locator("#live iframe").evaluate((f) => (f as HTMLIFrameElement).inert);
    expect(await inert(), "the app before the hand-over").toBe(true);
    const box = await page.locator("#live").boundingBox();
    if (!box) throw new Error("no window");

    // Escape with a card open closes the card (the app's own Escape) and keeps the window.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect(yours(page)).toHaveCount(1);
    expect(await inert()).toBe(false);
    await frame.locator("[role='option']").nth(1).dblclick();
    await expect(frame.locator("aside[aria-label='Inspector']")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(frame.locator("aside[aria-label='Inspector']")).toBeHidden();
    // No dialog drawn: the focused view's layer and the palette stay mounted while closed, hidden.
    await expect(frame.getByRole("dialog")).toHaveCount(0);
    await expect(yours(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(yours(page)).toHaveCount(0);
    expect(await inert()).toBe(true);

    // Pointer in, then out past the window: the page has its keys back (PageDown scrolls it).
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(true);
    await page.mouse.move(box.x + box.width / 2, Math.max(4, box.y - 40), { steps: 8 });
    await expect(yours(page)).toHaveCount(0);
    await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(false);
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press("PageDown");
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
  });

  test("Cmd+K in the handed-over app opens its palette; Escape closes it before giving the keys back", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const box = await page.locator("#live").boundingBox();
    if (!box) throw new Error("no window");
    const palette = frame.getByRole("dialog", { name: "Command Palette" });

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect(yours(page)).toHaveCount(1);
    await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(true);
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await expect(palette.getByRole("combobox")).toBeFocused();

    // Escape closes the palette (the app's own Escape); the window keeps the keys.
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await expect(frame.getByRole("dialog")).toHaveCount(0);
    await expect(yours(page)).toHaveCount(1);
    expect(await frame.evaluate(() => document.hasFocus())).toBe(true);

    // The next Escape, with nothing open, gives them back.
    await page.keyboard.press("Escape");
    await expect(yours(page)).toHaveCount(0);
    await expect(page.locator("#live .take")).toBeFocused();
    expect(await page.locator("#live iframe").evaluate((f) => (f as HTMLIFrameElement).inert)).toBe(
      true,
    );
  });

  test("a held Escape closes the opened picture and keeps the window", async ({ page }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const box = await page.locator("#live").boundingBox();
    if (!box) throw new Error("no window");
    const inspector = frame.locator("aside[aria-label='Inspector']");

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect(yours(page)).toHaveCount(1);
    await frame.locator("[role='option']").nth(1).dblclick();
    await expect(inspector).toBeVisible();
    await page.keyboard.down("Escape");
    await expect(inspector).toBeHidden();
    await expect(frame.getByRole("dialog")).toHaveCount(0);
    // The key is still down, and nothing is open any more.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.down("Escape");
      await page.waitForTimeout(40);
    }
    await page.keyboard.up("Escape");
    await expect(yours(page)).toHaveCount(1);
    expect(await frame.evaluate(() => document.hasFocus())).toBe(true);
    // Let go and pressed again, it gives the keyboard back.
    await page.keyboard.press("Escape");
    await expect(yours(page)).toHaveCount(0);
  });

  test("the demo's Escape counts every modal surface that modalOpen in @squurl/ui counts", () => {
    const read = (path: string) =>
      readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    const surface = /surface: ("[^"]+")/.exec(read("../../../packages/ui/src/modal.ts"))?.[1];
    expect(surface, "MODAL_SELECTOR.surface in packages/ui/src/modal.ts").toBeDefined();
    expect(read("../src/client/demo.tsx"), "demo.tsx's copy of it").toContain(surface ?? "");
  });
});

// With its movement: without it the view has closed before the pointer is gone.
test("the app cannot take the keys back on its own: a view still closing as the pointer leaves leaves them with the page", async ({
  page,
}) => {
  await page.goto("/");
  const frame = await demoFrame(page);
  const box = await page.locator("#live").boundingBox();
  if (!box) throw new Error("no window");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  await expect(yours(page)).toHaveCount(1);
  await frame.locator("[role='option']").nth(1).dblclick();
  await expect(frame.locator("aside[aria-label='Inspector']")).toBeVisible();

  // Escape closes the view and the pointer leaves before it settles. When it settles, the app
  // focuses its grid's card, and a focus() inside a frame takes the browser's focus with it.
  type Counted = Window & { cardFocusedWhileInert?: number };
  await frame.evaluate(() => {
    document.addEventListener("focusin", (e) => {
      const w = window as Counted;
      if (
        (e.target as Element).closest(".sq-grid-card") &&
        (frameElement as HTMLIFrameElement).inert
      )
        w.cardFocusedWhileInert = (w.cardFocusedWhileInert ?? 0) + 1;
    });
  });
  await page.evaluate(() => scrollTo(0, 0));
  // Both in one task: on a busy machine the view has long settled when a pointer sent after the key
  // arrives, and there is nothing left to see.
  await frame.evaluate(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    frameElement?.closest("#live")?.dispatchEvent(new PointerEvent("pointerleave"));
  });
  await page.mouse.move(box.x + box.width / 2, Math.max(4, box.y - 40), { steps: 2 });
  await expect(yours(page)).toHaveCount(0);
  await expect
    .poll(() => frame.evaluate(() => (window as Counted).cardFocusedWhileInert ?? 0))
    .toBeGreaterThan(0);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(false);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  const y = await page.evaluate(() => scrollY);
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
});

test("headings in order, landmarks, visible focus and readable contrast", async ({
  page,
  browserName,
}) => {
  for (const route of ROUTES) {
    await page.goto(route);
    const levels = await page
      .locator("h1, h2, h3, h4")
      .evaluateAll((els) => els.map((e) => Number(e.tagName[1])));
    expect(levels[0], route).toBe(1);
    expect(
      levels.filter((l) => l === 1),
      route,
    ).toHaveLength(1);
    for (let i = 1; i < levels.length; i++) {
      expect((levels[i] ?? 0) - (levels[i - 1] ?? 0), `${route} skips a level`).toBeLessThan(2);
    }
    for (const role of ["banner", "main", "contentinfo"] as const) {
      await expect(page.getByRole(role), route).toHaveCount(1);
    }
  }
  await page.goto("/");
  await page.keyboard.press(tabKey(browserName));
  await page.keyboard.press(tabKey(browserName));
  const ring = await page.evaluate(
    () => getComputedStyle(document.activeElement as Element).outlineColor,
  );
  expect(ring).toContain("229, 83, 26");
});

// The site's own words, against the ground they sit on: 4.5:1 or better. The app's parts answer for
// theirs in the app's own tests.
for (const scheme of ["light", "dark"] as const) {
  test(`every word can be read, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const route of ROUTES) {
      await page.goto(route);
      // WebKit fades a button's ground in when the page's style arrives: the words are read at rest.
      await page.evaluate(() =>
        Promise.allSettled(
          document
            .getAnimations()
            .filter((a) => a instanceof CSSTransition)
            .map((a) => a.finished),
        ),
      );
      expect(await page.evaluate(faint), route).toEqual([]);
    }
  });
}

/** In the page: the words that stand out too little. */
function faint(): string[] {
  const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r = 0, g = 0, b = 0]: number[]) => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const groundOf = (el: Element | null): number[] => {
    for (let e = el; e; e = e.parentElement) {
      const c = rgb(getComputedStyle(e).backgroundColor);
      if (c.length === 3 || (c[3] ?? 0) >= 0.9) return c.slice(0, 3);
    }
    return [255, 255, 255];
  };
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.textContent?.trim() || !el.checkVisibility()) continue;
    if (el.closest(".part, .menu, .only-heard, svg")) continue;
    const fg = lum(rgb(getComputedStyle(el).color));
    const bg = lum(groundOf(el));
    const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    if (ratio < 4.5) out.push(`${n.textContent.trim().slice(0, 30)}: ${ratio.toFixed(2)}`);
  }
  return out;
}

// Cloudflare answers a name that needs escaping ("hero@2x.webp") with a redirect to the escaped one.
test("every built file has a name that is served without a redirect", () => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  const names = readdirSync(dist, { recursive: true, encoding: "utf8" });
  expect(names).toContain("still/mac-light-2x.webp");
  expect(names.filter((name) => !/^[\w./-]+$/.test(name))).toEqual([]);
});

test("budgets: own script and first-paint CSS, no inline script or style", async ({ request }) => {
  const dist = fileURLToPath(new URL("../dist/assets/", import.meta.url));
  const gz = (prefix: string, ext: string) =>
    readdirSync(dist)
      .filter((n) => n.startsWith(prefix) && n.endsWith(ext))
      .reduce((sum, n) => sum + gzipSync(readFileSync(`${dist}${n}`), { level: 9 }).length, 0);
  expect(gz("shell-", ".js"), "shell script, gzipped").toBeLessThan(5 * 1024);
  expect(gz("index-", ".js"), "the home page's own script, gzipped").toBeLessThan(8 * 1024);
  for (const route of ROUTES) {
    const html = await (await request.get(route)).text();
    expect(html, route).not.toMatch(/\sstyle=|<style/);
    // Every stylesheet the page links, whatever the build names it: its first-paint CSS.
    const sheets = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/g)];
    const css = sheets.reduce(
      (sum, [, n]) => sum + gzipSync(readFileSync(`${dist}${n}`), { level: 9 }).length,
      0,
    );
    expect(css, `${route} first-paint CSS, gzipped`).toBeGreaterThan(1024);
    expect(css, `${route} first-paint CSS, gzipped`).toBeLessThan(20 * 1024);
  }
});

/** Has every picture in the page drawn, those below the first screen too. */
async function everyPicture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const shown = [...document.images].filter((i) => i.getClientRects().length > 0);
    for (const img of shown) img.loading = "eager";
    await Promise.all(shown.map((img) => img.decode()));
  });
}

// Screenshot baselines of the home page (macOS only, like the app's snapshots). The live demo is
// blocked so the still stays, and flat tones stand in for the still and the sample pictures.
const pictures = async (
  browser: Browser,
  name: string,
  { url = "/", width, scheme, fullPage = true }: Shot,
) => {
  const context = await browser.newContext({
    viewport: { width, height: fullPage ? 900 : 1260 },
    colorScheme: scheme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await seen(page, scheme);
  await page.route(/\/demo(\?|$)/, (r) => r.abort());
  await page.route(/\/(samples\/(grid|small)|still)\//, (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800"><rect width="640" height="800" fill="#b5afa6"/></svg>`,
    }),
  );
  await page.goto(url);
  await everyPicture(page);
  // Everything at once is drawn by the page itself, except on a phone.
  if (width >= 768)
    await expect(page.locator("#wall canvas")).toHaveAttribute("data-pictures", /^\d{3}$/);
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage });
  await context.close();
};
interface Shot {
  url?: string;
  width: number;
  scheme: "light" | "dark";
  fullPage?: boolean;
}

for (const scheme of ["light", "dark"] as const) {
  for (const width of [1440, 1024, 768, 390]) {
    test(`home page at ${width}, ${scheme}`, async ({ browser, browserName }) => {
      test.skip(process.platform !== "darwin" || browserName !== "chromium", "macOS Chromium only");
      await pictures(browser, `home-${width}-${scheme}`, { width, scheme });
    });
  }
  test(`home page's first screen with a release, ${scheme}`, async ({ browser, browserName }) => {
    test.skip(process.platform !== "darwin" || browserName !== "chromium", "macOS Chromium only");
    const url = `http://127.0.0.1:${fixturePort()}/`;
    await pictures(browser, `home-released-1440-${scheme}`, {
      url,
      width: 1440,
      scheme,
      fullPage: false,
    });
  });
}
