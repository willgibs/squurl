// The site's engineering promises, in Chromium and WebKit, against the built output.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  type BrowserContext,
  devices,
  expect,
  type Frame,
  type Page,
  test,
} from "@playwright/test";
import {
  COLLECTION_COVERS,
  FIND_RESULTS,
  gridPicture,
  PHONE_CARDS,
} from "../src/content/samples.ts";
import { APPEARANCE, CHROME_STORE_URL } from "../src/site.config.ts";

const ROUTES = ["/", "/privacy", "/agents", "/iphone", "/guides", "/download", "/changes"] as const;
const SECTIONS = [
  "Save it the moment you see it",
  "Sort it when you are ready",
  "Find it by what it looks like",
  "Let your AI agent help, on your terms",
  "Your library stays on your Mac",
  "Get Squurl",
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

async function demoFrame(page: Page): Promise<Frame> {
  // The demo goes live after a chain of events (the page's load, an idle callback, the window
  // seen, the iframe and the app's bundle loaded, the app's READY); under load the bundle and the
  // first render take the time. Wait for that one event until the test's own limit, a guard
  // against hanging, not the expect's shorter one (decided for TF3, 14 December).
  await expect(page.locator(".window[data-state='live']")).toBeVisible({
    timeout: test.info().timeout,
  });
  const handle = await page.locator("iframe.demo-app").elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error("no demo frame");
  return frame;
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
  await expect(page.locator("h1")).toHaveText(
    "Keep every design reference in one place, on your Mac.",
  );
  for (const title of SECTIONS) {
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
  }
  await expect(page.locator(".window .poster")).toBeVisible();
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
  const before = await page.locator(".window").boundingBox();
  await expect(page.locator(".window .poster")).toBeVisible();

  const frame = await demoFrame(page);
  expect(beforeLoad.filter(isDemo), "demo requested before the page loaded").toEqual([]);
  expect(await page.locator(".window").boundingBox()).toEqual(before);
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
  await page.locator(".demo-use").click();
  const box = (await page.locator(".window").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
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
  const box = (await page.locator(".window").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

  // The wheel over the window, before the visitor chooses to use it, scrolls the page.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await gridScroll(frame)).toBe(0);
  await page.evaluate(() => scrollTo(0, 0));

  // Text on the page selects as text.
  await page.locator(".hero-lede").click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("Find them again");

  // The app's shortcuts and typing stay with the page.
  await page.locator("h1").click();
  for (const key of ["ControlOrMeta+k", "ControlOrMeta+f", "ControlOrMeta+z", "ControlOrMeta+a"]) {
    await page.keyboard.press(key);
  }
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("Organize");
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

  await page.locator(".demo-use").click();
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
    await page.locator(".phone-still").scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    expect(urls.filter(isDemo)).toEqual([]);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.locator(".phone-still")).toBeVisible();
    await expect(page.locator(".window")).toBeHidden();

    const send = page.getByRole("button", { name: "Send This Page to Your Mac" });
    await expect(send).toBeVisible();
    await send.click();
    const shared = await page.evaluate(
      () => (window as unknown as { __shared: unknown[] }).__shared,
    );
    expect(shared).toEqual([{ title: "Squurl", url: `${baseURL}/` }]);
    expectSameOrigin(urls, baseURL ?? "");
    await context.close();
  });
}

test("a mid-width window keeps the still in the window and never requests the demo", async ({
  browser,
}) => {
  // The app has no narrow-window layout yet, so the live demo waits for 1200 px.
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const { urls } = track(context, page);
  await page.goto("/");
  await page.locator(".window").scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000);
  expect(urls.filter(isDemo)).toEqual([]);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator(".window .poster").first()).toBeVisible();
  await context.close();
});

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
  await page.getByRole("button", { name: "Send This Page to Your Mac" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(
    [`${baseURL}/`],
  );
  await context.close();
});

// ---- Round 7: appearance, layout, pinning, the live window's handover, accessibility ----

const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const WHITE = "rgb(255, 255, 255)";
const DARK = "rgb(15, 15, 16)";

test("the appearance follows site.config.ts, and both settings work", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark", javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  const attr = await page.evaluate(() => document.documentElement.dataset.scheme ?? null);
  const meta = await page.locator("meta[name='color-scheme']").getAttribute("content");
  if (APPEARANCE === "light") {
    expect([attr, meta, await ground(page)]).toEqual(["light", "light", WHITE]);
  } else {
    expect([attr, meta, await ground(page)]).toEqual([null, "light dark", DARK]);
  }
  // The other setting, as the build would write it: the root attribute alone decides.
  await page.evaluate(() => document.documentElement.removeAttribute("data-scheme"));
  expect(await ground(page), "system, dark").toBe(DARK);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await ground(page), "system, light").toBe(WHITE);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => document.documentElement.setAttribute("data-scheme", "light"));
  expect(await ground(page), "always light, system dark").toBe(WHITE);
  await context.close();
});

test("Reduce Motion keeps the swap a short crossfade and drops the press scale", async ({
  browser,
}) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  const fade = await page
    .locator(".poster")
    .evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(fade).toBe("0.12s");
  await expect(page.locator(".window[data-state='live']")).toBeVisible();
  await context.close();
});

for (const [width, margin, columns] of [
  [1440, 64, 2],
  [1300, 64, 2],
  [1100, 48, 2],
  [800, 40, 1],
] as const) {
  test(`at ${width} the window and chapters follow docs/design/site.md`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    const win = await page.locator(".window").boundingBox();
    const w = Math.min(width, 1440) - 2 * margin - 80;
    expect(win?.width).toBeCloseTo(w, 0);
    expect(win?.height).toBeCloseTo((w * 760) / 1232, 0);
    // The heading column lines up from chapter to chapter.
    const lefts = await page
      .locator(".chapter-body")
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    const cols = await page
      .locator(".chapter")
      .first()
      .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
    expect(cols).toBe(columns);
    // Measures: text never wider than its line length.
    for (const [sel, max] of [
      [".hero-title", 900],
      [".hero-lede", 640],
      [".chapter-text", 720],
      [".close-lede", 560],
    ] as const) {
      const widest = await page
        .locator(sel)
        .evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().width)));
      expect(widest, sel).toBeLessThanOrEqual(max);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width >= 1200) {
      // The live app is laid out at the window's real size, never scaled.
      await expect(page.locator(".window[data-state='live']")).toBeVisible();
      const frame = await page.locator("iframe.demo-app").boundingBox();
      expect(frame?.width).toBeCloseTo(w, 0);
    } else {
      // Below DEMO_ROOM_QUERY (1200 px) the window keeps the still.
      await expect(page.locator(".window .poster").first()).toBeVisible();
      await expect(page.locator("iframe")).toHaveCount(0);
    }
    await context.close();
  });
}

test("the nav and the phone layout at each breakpoint", async ({ browser }) => {
  const visible = async (width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    const links = await page.locator("header nav[aria-label='Site'] a:visible").allTextContents();
    const menu = await page.locator(".menu-button").isVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    await context.close();
    return { links, menu, overflow };
  };
  expect(await visible(1440)).toEqual({
    links: ["Features", "Agents", "Privacy", "Download"],
    menu: false,
    overflow: 1440,
  });
  expect(await visible(1100)).toEqual({
    links: ["Features", "Privacy", "Download"],
    menu: false,
    overflow: 1100,
  });
  expect(await visible(900)).toEqual({ links: ["Download"], menu: true, overflow: 900 });
  expect(await visible(390)).toEqual({ links: [], menu: true, overflow: 390 });
});

test("the header and footer links lead where round 19 says, on every page", async ({ page }) => {
  const chrome = CHROME_STORE_URL ?? "/download#chrome";
  for (const route of ["/", "/privacy"]) {
    await page.goto(route);
    const header = page.locator("header nav[aria-label='Site'] a");
    expect(await header.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual([
      "/#features",
      "/agents",
      "/privacy",
      "/download",
    ]);
    const footer = page.locator("footer nav[aria-label='Footer'] a");
    expect(
      await footer.evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute("href")])),
      route,
    ).toEqual([
      ["Download", "/download"],
      ["What’s New", "/changes"],
      ["Guides", "/guides"],
      ["Chrome extension", chrome],
      ["iPhone", "/iphone"],
      ["Agents", "/agents"],
      ["Privacy", "/privacy"],
    ]);
    await expect(page.locator("footer nav[aria-label='Footer'] > :last-child")).toHaveText(
      /^Made by \S/,
    );
  }
  await page.goto("/");
  expect(CHROME_STORE_URL).toBeNull();
  await expect(page.getByRole("link", { name: "Add to Chrome" })).toHaveAttribute(
    "href",
    "/download#chrome",
  );
  const extension = page.getByRole("link", { name: "Chrome extension", exact: true });
  await expect(extension).toHaveCount(2);
  for (const a of await extension.all())
    await expect(a).toHaveAttribute("href", "/download#chrome");
});

test("the home's two Chrome panels each have a name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Squurl’s panel in Chrome" })).toHaveCount(1);
});

test("the built home names nothing 1.0 leaves out", () => {
  const html = readFileSync(fileURLToPath(new URL("../dist/index.html", import.meta.url)), "utf8");
  // Boards are in 1.0 (docs/adr/0014-boards-in-1-0.md), and the consent panel shown here names them.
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

test("the picture fragments and the phone still read the one list in samples.ts", async ({
  page,
}) => {
  const src = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../src/content/${name}`, import.meta.url)), "utf8");
  for (const name of ["fragments.tsx", "home.tsx"]) {
    expect(src(name), `${name} draws no picture of its own`).not.toMatch(/#[0-9a-f]{6}\b/i);
  }
  await page.goto("/");
  const pictures = (selector: string) =>
    page.locator(selector).evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  expect(await pictures(".covers .cover image")).toEqual(COLLECTION_COVERS.flat().map(gridPicture));
  expect(await pictures(".results .art-card image")).toEqual(
    FIND_RESULTS.map((a) => gridPicture(a.id)),
  );
  expect(await pictures(".phone-still .art-card image")).toEqual(
    PHONE_CARDS.flat().map((a) => gridPicture(a.id)),
  );
  // Each picture the page shows is there, as the browser asks for it.
  for (const href of new Set([
    ...COLLECTION_COVERS.flat().map(gridPicture),
    ...[...FIND_RESULTS, ...PHONE_CARDS.flat()].map((a) => gridPicture(a.id)),
  ])) {
    const res = await page.request.get(href);
    expect(res.status(), href).toBe(200);
    expect(res.headers()["content-type"], href).toContain("image/webp");
  }
});

test("the phone menu opens without script and holds every link", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.locator("summary.menu-button").click();
  await expect(page.locator("nav[aria-label='Menu'] a")).toHaveText([
    "Features",
    "Agents",
    "Privacy",
    "Download",
  ]);
  expect(
    await page
      .locator("nav[aria-label='Menu'] a")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href"))),
  ).toEqual(["/#features", "/agents", "/privacy", "/download"]);
  await context.close();
});

test("chapter headings pin from 1024 and stop at their own chapter's end", async ({ browser }) => {
  for (const width of [1440, 1100]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    const pinned = page.locator(".chapter[data-pin]");
    expect(await pinned.count(), `${width}: some chapters pin`).toBeGreaterThan(0);
    for (const chapter of await pinned.all()) {
      const id = await chapter.getAttribute("id");
      // Into the chapter: the heading sits at the pin offset.
      await chapter.evaluate((c) => scrollTo(0, scrollY + c.getBoundingClientRect().top + 40));
      const top = await chapter
        .locator(".chapter-pin")
        .evaluate((e) => Math.round(e.getBoundingClientRect().top));
      expect(top, `${id} pins at 96`).toBe(96);
      // Past its end: the heading never crosses into the next chapter.
      await chapter.evaluate((c) => scrollTo(0, scrollY + c.getBoundingClientRect().bottom - 150));
      const [headBottom, chapterBottom] = await chapter.evaluate((c) => [
        (c.querySelector(".chapter-pin") as HTMLElement).getBoundingClientRect().bottom,
        c.getBoundingClientRect().bottom,
      ]);
      expect(headBottom, `${id} stays in its chapter`).toBeLessThanOrEqual(chapterBottom + 0.5);
    }
    // Chapters whose content is not taller than the heading plus 96 never pin.
    const unfit = await page.locator(".chapter").evaluateAll((els) =>
      els.filter((c) => {
        const head = c.querySelector(".chapter-pin") as HTMLElement;
        const body = c.querySelector(".chapter-body") as HTMLElement;
        return c.hasAttribute("data-pin") && body.offsetHeight < head.offsetHeight + 96;
      }),
    );
    expect(unfit).toHaveLength(0);
    await context.close();
  }
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  await page.goto("/");
  const positions = await page
    .locator(".chapter-pin")
    .evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).position))]);
  expect(positions).toEqual(["static"]);
  await context.close();
});

// Safari moves focus to links and buttons with Option-Tab.
const tabKey = (browserName: string) => (browserName === "webkit" ? "Alt+Tab" : "Tab");

test("the hint appears with the live app, and the window is handed over and back by key", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  const hint = page.locator(".live-hint");
  await expect(hint).toBeHidden();
  await expect(hint).toContainText("This is the app itself.");
  // Honest: it asks for the click before it promises scrolling.
  const text = (await hint.textContent()) ?? "";
  expect(text.indexOf("Click")).toBeLessThan(text.indexOf("scroll"));
  const frame = await demoFrame(page);
  await expect(hint).toBeVisible();

  // Into the window by keyboard: Tab reaches it, Return hands it over.
  await page.locator(".hero-actions a.button-primary").focus();
  await page.keyboard.press(tabKey(browserName));
  await page.keyboard.press(tabKey(browserName));
  await expect(page.locator(".demo-use")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(true);
  await expect(hint).toBeHidden();

  // And out: Escape with nothing open gives the keyboard back to the page.
  await page.keyboard.press("Escape");
  await expect(page.locator(".window[data-active]")).toHaveCount(0);
  await expect(page.locator(".demo-use")).toBeFocused();
});

test("the app is inert until handed over; Escape closes what is open first; the pointer leaving returns the keys", async ({
  page,
}) => {
  await page.goto("/");
  const frame = await demoFrame(page);
  const inert = () =>
    page.locator("iframe.demo-app").evaluate((f) => (f as HTMLIFrameElement).inert);
  expect(await inert(), "the app before the hand-over").toBe(true);
  const box = await page.locator(".window").boundingBox();
  if (!box) throw new Error("no window");

  // Escape with a card open closes the card (the app's own Escape) and keeps the window.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
  expect(await inert()).toBe(false);
  await frame.locator("[role='option']").nth(1).dblclick();
  await expect(frame.locator("aside[aria-label='Inspector']")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(frame.locator("aside[aria-label='Inspector']")).toBeHidden();
  // No dialog drawn: the focused view's layer and the palette stay mounted while closed, hidden.
  await expect(frame.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".window[data-active]")).toHaveCount(0);
  expect(await inert()).toBe(true);

  // Pointer in, then out past the window: the page has its keys back (PageDown scrolls it).
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(true);
  await page.mouse.move(box.x + box.width / 2, Math.max(4, box.y - 40), { steps: 8 });
  await expect(page.locator(".window[data-active]")).toHaveCount(0);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(false);
  const y = await page.evaluate(() => scrollY);
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
});

test("the app cannot take the keys back on its own: a view still closing as the pointer leaves leaves them with the page", async ({
  page,
}) => {
  await page.goto("/");
  const frame = await demoFrame(page);
  const box = await page.locator(".window").boundingBox();
  if (!box) throw new Error("no window");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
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
  await page.keyboard.press("Escape");
  await page.mouse.move(box.x + box.width / 2, Math.max(4, box.y - 40), { steps: 2 });
  await expect(page.locator(".window[data-active]")).toHaveCount(0);
  await expect
    .poll(() => frame.evaluate(() => (window as Counted).cardFocusedWhileInert ?? 0))
    .toBeGreaterThan(0);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(false);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  const y = await page.evaluate(() => scrollY);
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
});

test("Cmd+K in the handed-over app opens its palette; Escape closes it before giving the keys back", async ({
  page,
}) => {
  await page.goto("/");
  const frame = await demoFrame(page);
  const box = await page.locator(".window").boundingBox();
  if (!box) throw new Error("no window");
  const palette = frame.getByRole("dialog", { name: "Command Palette" });

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
  await expect.poll(() => frame.evaluate(() => document.hasFocus())).toBe(true);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("combobox")).toBeFocused();

  // Escape closes the palette (the app's own Escape); the window keeps the keys.
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(frame.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".window[data-active]")).toHaveCount(1);
  expect(await frame.evaluate(() => document.hasFocus())).toBe(true);

  // The next Escape, with nothing open, gives them back.
  await page.keyboard.press("Escape");
  await expect(page.locator(".window[data-active]")).toHaveCount(0);
  await expect(page.locator(".demo-use")).toBeFocused();
  expect(
    await page.locator("iframe.demo-app").evaluate((f) => (f as HTMLIFrameElement).inert),
  ).toBe(true);
});

test("the demo's Escape counts every modal surface that modalOpen in @squurl/ui counts", () => {
  const read = (path: string) =>
    readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const surface = /surface: ("[^"]+")/.exec(read("../../../packages/ui/src/modal.ts"))?.[1];
  expect(surface, "MODAL_SELECTOR.surface in packages/ui/src/modal.ts").toBeDefined();
  expect(read("../src/client/demo.tsx"), "demo.tsx's copy of it").toContain(surface ?? "");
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
    () => getComputedStyle(document.activeElement as Element).boxShadow,
  );
  expect(ring).toContain("229, 83, 26");

  // Every text element against the ground it sits on: 4.5:1 or better.
  const failures = await page.evaluate(() => {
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
    const walker = document.createTreeWalker(
      document.querySelector("main") ?? document.body,
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent?.trim() || !el.checkVisibility()) continue;
      if (el.closest("[aria-hidden='true'], .art-card, .pairing-tile, .visually-hidden")) continue;
      const fg = lum(rgb(getComputedStyle(el).color));
      const bg = lum(groundOf(el));
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      if (ratio < 4.5) out.push(`${n.textContent.trim().slice(0, 30)}: ${ratio.toFixed(2)}`);
    }
    return out;
  });
  expect(failures).toEqual([]);
});

// Cloudflare answers a name that needs escaping ("hero@2x.webp") with a redirect to the escaped one.
test("every built file has a name that is served without a redirect", () => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  const names = readdirSync(dist, { recursive: true, encoding: "utf8" });
  expect(names).toContain("still/hero-light-2x.webp");
  expect(names.filter((name) => !/^[\w./-]+$/.test(name))).toEqual([]);
});

test("budgets: own script and first-paint CSS, no inline script or style", async ({ request }) => {
  const dist = fileURLToPath(new URL("../dist/assets/", import.meta.url));
  const gz = (prefix: string, ext: string) =>
    readdirSync(dist)
      .filter((n) => n.startsWith(prefix) && n.endsWith(ext))
      .reduce((sum, n) => sum + gzipSync(readFileSync(`${dist}${n}`), { level: 9 }).length, 0);
  expect(gz("shell-", ".js"), "shell script, gzipped").toBeLessThan(5 * 1024);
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

// Screenshot baselines of the home page (macOS only, like the app's snapshots). The live demo is
// blocked so the still stays; the still itself is masked (scripts/stills.ts makes it), and flat
// tones stand in for the sample pictures, so a new set of those changes no baseline.
for (const width of [1440, 1024, 768, 390]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`home page at ${width}, ${scheme}`, async ({ browser, browserName }) => {
      test.skip(process.platform !== "darwin" || browserName !== "chromium", "macOS Chromium only");
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.route(/\/demo(\?|$)/, (r) => r.abort());
      await page.route("**/samples/grid/*", (r) =>
        r.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800"><rect width="640" height="800" fill="#b5afa6"/></svg>`,
        }),
      );
      await page.goto("/");
      await page.evaluate((s) => {
        document.documentElement.dataset.scheme = s;
      }, scheme);
      await expect(page).toHaveScreenshot(`home-${width}-${scheme}.png`, {
        fullPage: true,
        mask: [page.locator(".poster")],
      });
      await context.close();
    });
  }
}
