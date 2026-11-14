// The site's engineering promises, in Chromium and WebKit, against the built output.
import {
  type BrowserContext,
  devices,
  expect,
  type Frame,
  type Page,
  test,
} from "@playwright/test";

const ROUTES = ["/", "/privacy", "/agents", "/iphone", "/download"] as const;
const SECTIONS = ["Collect", "Organise", "Find", "Agents", "Privacy", "Get it"];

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

const isDemo = (url: string) => /\/demo(?:$|\?)|\/assets\/demo-|demo-worker|sample-art/.test(url);

function expectSameOrigin(urls: readonly string[], base: string) {
  const origin = new URL(base).origin;
  const foreign = urls.filter((u) => !u.startsWith(`${origin}/`) && !u.startsWith("blob:"));
  expect(foreign, "requests to another origin").toEqual([]);
}

async function demoFrame(page: Page): Promise<Frame> {
  await expect(page.locator(".demo[data-state='live']")).toBeVisible();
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
  await expect(page.locator(".demo svg.still")).toBeVisible();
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
  await expect(page.locator("main a[href$='.dmg'], main a[download]")).toHaveCount(0);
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
  const before = await page.locator(".demo").boundingBox();
  await expect(page.locator(".demo svg.still")).toBeVisible();

  const frame = await demoFrame(page);
  expect(beforeLoad.filter(isDemo), "demo requested before the page loaded").toEqual([]);
  expect(await page.locator(".demo").boundingBox()).toEqual(before);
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
  const box = (await page.locator(".demo").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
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
  const box = (await page.locator(".demo").boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

  // The wheel over the window, before the visitor chooses to use it, scrolls the page.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await gridScroll(frame)).toBe(0);
  await page.evaluate(() => scrollTo(0, 0));

  // Text on the page selects as text.
  await page.locator(".lede").click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("free app");

  // The app's shortcuts and typing stay with the page.
  await page.locator("h1").click();
  for (const key of ["ControlOrMeta+k", "ControlOrMeta+f", "ControlOrMeta+z", "ControlOrMeta+a"]) {
    await page.keyboard.press(key);
  }
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("Organise");
  await page.keyboard.type("poster");
  for (const key of ["ArrowRight", "Enter", "Delete", "ArrowDown", "PageDown"]) {
    await page.keyboard.press(key);
  }
  const inside = await frame.evaluate(() => ({
    focused: document.hasFocus(),
    selected: document.querySelectorAll("[role='option'][aria-selected='true']").length,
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
    await page.locator(".demo").scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    expect(urls.filter(isDemo)).toEqual([]);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.locator(".demo svg.still")).toBeVisible();

    const send = page.getByRole("button", { name: "Send this page to your Mac" });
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
  await page.getByRole("button", { name: "Send this page to your Mac" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(
    [`${baseURL}/`],
  );
  await context.close();
});

test("light and dark follow the system, and Reduce Motion stills the swap", async ({ browser }) => {
  const ground = async (colorScheme: "light" | "dark") => {
    const context = await browser.newContext({ colorScheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await expect(page.locator("iframe.demo-app")).toHaveCount(1);
    const fade = await page
      .locator("iframe.demo-app")
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    await context.close();
    return { bg, fade };
  };
  const light = await ground("light");
  const dark = await ground("dark");
  expect(light.bg).not.toEqual(dark.bg);
  expect(light.fade).toBe("0s");
});
