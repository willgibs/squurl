// How the home page behaves (docs/design/site.md §5 and §6): what answers a press, what moves by
// itself and what never does.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { live, stillHand, tabKey } from "./live.ts";

const HOME = readFileSync(fileURLToPath(new URL("../dist/index.html", import.meta.url)), "utf8");

/** Brings a panel to the middle of the window. */
const center = (page: Page, sel: string) =>
  page.locator(sel).evaluate((el) => {
    document.documentElement.style.scrollBehavior = "auto";
    el.scrollIntoView({ block: "center" });
  });

/** Everything a press or a scene changes in each panel, noted by name while the panel is in view. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: Record<string, number> = {};
    Object.assign(window, { __seen: seen });
    for (const id of ["finder", "steps", "table", "said"]) {
      const panel = document.getElementById(id) as HTMLElement;
      new MutationObserver((changes) => {
        // Fetching the pictures of the other answers shows nothing.
        if (changes.every((c) => c.attributeName === "loading")) return;
        const { top, bottom } = panel.getBoundingClientRect();
        if (bottom > 0 && top < innerHeight) seen[id] = (seen[id] ?? 0) + 1;
      }).observe(panel, { subtree: true, attributes: true, childList: true });
    }
  });
/** The panels in which something changed during the next `ms`. */
const moved = async (page: Page, ms: number): Promise<string[]> => {
  const seen = () => (window as unknown as { __seen: Record<string, number> }).__seen;
  await page.evaluate(() => {
    const now = (window as unknown as { __seen: Record<string, number> }).__seen;
    for (const id of Object.keys(now)) delete now[id];
  });
  await page.waitForTimeout(ms);
  return Object.keys(await page.evaluate(seen));
};

test("Tab reaches every control in order, is always seen, and is not caught by the app", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  await live(page);
  const stops: string[] = [];
  for (let n = 0; n < 60; n++) {
    await page.keyboard.press(tabKey(browserName));
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const { outlineStyle, boxShadow } = getComputedStyle(el);
      const ring = outlineStyle !== "none" || boxShadow !== "none" || el.matches(".take");
      const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
      return `${el.tagName === "IFRAME" ? "IN THE APP" : name}${ring ? "" : " NO RING"}`;
    });
    if (!at) break;
    stops.push(at);
  }
  expect(stops.filter((s) => /NO RING|IN THE APP/.test(s))).toEqual([]);
  const order = [
    "Skip to content",
    "Try It Here",
    "Not out yet",
    "Use the app. Press Escape inside it to leave.",
    "A color",
    "Where are my files?",
    "Is it really free?",
    "Privacy",
  ].map((name) => stops.findIndex((s) => s.startsWith(name)));
  expect(order, stops.join(" | ")).toEqual([...order].sort((a, b) => a - b));
  expect(order).not.toContain(-1);
});

for (const [name, contextOptions] of [
  ["", {}],
  [" with Reduce Motion", { reducedMotion: "reduce" }],
] as [string, BrowserContextOptions][]) {
  test.describe(`the search${name}`, () => {
    test.use({ contextOptions });

    test("answers a press and tells what it found", async ({ page }) => {
      await page.goto("/");
      const [count, order, heard] = ["#count", "#order", "#heard"].map((id) => page.locator(id));
      const shown = () =>
        page
          .locator("#grid figure:not([data-out]) img")
          .evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
      const colors = await shown();
      expect(colors.length).toBeGreaterThan(5);

      await page.locator("[data-way=word]").focus();
      await page.keyboard.press("Enter");
      await expect(order as NonNullable<typeof order>).toHaveText("Best match first");
      await expect(heard as NonNullable<typeof heard>).toHaveText(
        /^\d+ items\. Best match first\.$/,
      );
      expect(await shown()).not.toEqual(colors);

      await page.locator(".three [data-way=like]").click();
      await expect(order as NonNullable<typeof order>).toHaveText("Most alike first");

      // Any of the library's own colors, by its swatch.
      await page.locator(".three [data-way=color]").click();
      const chip = page.locator("[data-ask=color] .sq-shell-tag-token-text");
      const swatch = page.locator(".sq-swatch-button").nth(6);
      const color = ((await swatch.getAttribute("aria-label")) ?? "").slice(1).toUpperCase();
      await swatch.click();
      await expect(chip).toContainText(color);
      await expect(swatch).toHaveAttribute("aria-pressed", "true");
      const found = JSON.parse((await page.locator("#find").getAttribute("data-answers")) ?? "{}");
      await expect(count as NonNullable<typeof count>).toHaveText(
        found.color[`#${color.toLowerCase()}`].count,
      );
    });
  });
}

test("one question is open at a time", async ({ page }) => {
  await page.goto("/");
  await page.locator("summary").nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("details[open]")).toHaveCount(1);
  await expect(page.locator("details").nth(2)).toHaveAttribute("open", "");
});

test("one thing moves at a time, and nothing out of view", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await watch(page);
  for (const [sel, ms] of [
    ["finder", 8000],
    ["steps", 7500],
    ["table", 5000],
    ["said", 6500],
  ] as const) {
    await center(page, `#${sel}`);
    await page.waitForTimeout(300);
    expect(await moved(page, ms), `with #${sel} in the middle`).toEqual([sel]);
  }
  await center(page, "#questions");
  await page.waitForTimeout(300);
  expect(await moved(page, 5000), "with the questions in the middle").toEqual([]);
});

test("the hand goes about the live app while it is looked at, and rests while it is not", async ({
  page,
}) => {
  await page.goto("/");
  await live(page);
  const places = async (ms: number) => {
    const at = new Set<string>();
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(150))
      at.add(await page.locator("#live .hand").evaluate((h) => getComputedStyle(h).transform));
    return at.size;
  };
  await expect.poll(() => places(1500), { timeout: 60_000 }).toBeGreaterThan(3);
  await center(page, "#questions");
  // The press it is on is finished first.
  await page.waitForTimeout(3000);
  expect(await places(4000)).toBe(1);
});

test("a scene leaves every panel as the page was built", async ({ page }) => {
  await page.goto("/");
  await center(page, "#said");
  await expect(page.locator("#said .read").nth(1)).toHaveCSS("opacity", "1", { timeout: 20_000 });
  await center(page, ".end");
  await center(page, "#steps");
  await expect(page.locator("#steps .without")).toBeVisible({ timeout: 20_000 });
  await center(page, "#questions");
  await expect(page.locator("#steps .with")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#steps .without")).toBeHidden();
  await expect(page.locator("#said .read").first()).toHaveCSS("opacity", "1");
  await expect(page.locator("#said .read").nth(1)).toHaveCSS("opacity", "0");
});

test("with Reduce Motion the board and what an agent reads of it stand still", async ({
  browser,
}) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  const section = page.locator("#said");
  const built = await section.evaluate((el) => el.outerHTML);
  await center(page, "#said");
  // Longer than the scene stays on its first picture.
  await page.waitForTimeout(5000);
  expect(await section.evaluate((el) => el.outerHTML)).toBe(built);
  await expect(page.locator("#said .read").first()).toHaveCSS("opacity", "1");
  await context.close();
});

test("an agent reads what stands under the picture in the middle of the board", async ({
  page,
}) => {
  await page.goto("/");
  await center(page, "#said");
  const reads = page.locator("#said .read");
  for (let i = 0; i < (await reads.count()); i++) {
    await expect(reads.nth(i)).toHaveAttribute("data-on", "", { timeout: 20_000 });
    const picture = page.locator("#said [data-now]");
    await expect(picture).toHaveCount(1);
    // Read at once, before the page goes on to the next.
    const {
      caption,
      lead,
      words,
      shows,
      reads: read,
    } = await page.evaluate(() => {
      const on = document.querySelector("#said .read[data-on]") as HTMLElement;
      const node = document.querySelector("#said [data-now]") as HTMLElement;
      const text = (el: ParentNode, sel: string) => el.querySelector(sel)?.textContent ?? "";
      return {
        caption: text(node, ".sq-take__line"),
        lead: text(on, ".read-lead"),
        words: text(on, ".read-words"),
        shows: node.querySelector("img")?.getAttribute("src"),
        reads: on.querySelector("img")?.getAttribute("src"),
      };
    });
    expect(caption).toBe(`${lead} · ${words}`);
    expect(read).toBe(shows);
    // It has come to the middle, with its caption whole.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const plate = (document.querySelector("#said .said") as Element).getBoundingClientRect();
          const node = document.querySelector("#said [data-now]") as Element;
          const [box, line] = [node, node.querySelector(".sq-take") as Element].map((el) =>
            el.getBoundingClientRect(),
          ) as [DOMRect, DOMRect];
          const off = (box.left + box.right - plate.left - plate.right) / 2;
          return Math.abs(off) < 1 && box.top > plate.top && line.bottom < plate.bottom;
        }),
      )
      .toBe(true);
  }
});

test("the last pictures rise once, and the footer's line cuts one in every column", async ({
  page,
}) => {
  await page.goto("/");
  const low = () =>
    page
      .locator("#rise > div")
      .evaluateAll((els) => els.map((e) => new DOMMatrixReadOnly(getComputedStyle(e).transform).f));
  expect(new Set(await low())).toEqual(new Set([40]));
  await center(page, "#rise");
  await expect.poll(async () => new Set(await low())).toEqual(new Set([0]));
  await center(page, "#finder");
  await center(page, "#rise");
  expect(new Set(await low())).toEqual(new Set([0]));

  for (const width of [360, 375, 430, 700, 768, 900, 1024, 1150, 1280, 1440, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    const uncut = await page.locator("#rise").evaluate((box) => {
      const { bottom } = box.getBoundingClientRect();
      const foot = document.querySelector("footer")?.getBoundingClientRect().top ?? 0;
      const columns = [...box.children].filter((c) => (c as HTMLElement).offsetWidth > 0);
      const cut = (column: Element) =>
        [...column.children].some((i) => {
          const r = i.getBoundingClientRect();
          return r.top < bottom - 8 && r.bottom > bottom;
        });
      return Math.abs(foot - bottom) > 1 ? columns.length : columns.filter((c) => !cut(c)).length;
    });
    expect(uncut, `columns not cut by the line at ${width}`).toBe(0);
  }
});

test("the live app fills its window at every width, and is never narrower than it allows", async ({
  browser,
}) => {
  for (const width of [768, 834, 1024, 1280, 1800]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    await live(page);
    const { off, wide } = await page.locator("#live").evaluate((win) => {
      const frame = win.querySelector("iframe") as HTMLIFrameElement;
      const [a, b] = [win.getBoundingClientRect(), frame.getBoundingClientRect()];
      const edges = [b.left - a.left, b.top - a.top, b.right - a.right, b.bottom - a.bottom];
      return { off: Math.max(...edges.map(Math.abs)), wide: frame.contentWindow?.innerWidth ?? 0 };
    });
    expect(off, `at ${width}`).toBeLessThanOrEqual(1);
    expect(wide, `at ${width}`).toBeGreaterThanOrEqual(800);
    await context.close();
  }
});

test("the small bar follows once the first screen has gone, and is out of reach until then", async ({
  page,
}) => {
  await page.goto("/");
  const bar = page.locator("#follow");
  await expect(bar).toHaveJSProperty("inert", true);
  await center(page, "#steps");
  await expect(bar).toHaveJSProperty("inert", false);
  await expect(bar).toBeInViewport();
  await page.evaluate(() => scrollTo(0, 0));
  await expect(bar).toHaveJSProperty("inert", true);
});

test.describe("with Reduce Motion", () => {
  test.use(stillHand);

  test("nothing moves by itself", async ({ page }) => {
    await page.goto("/");
    await live(page);
    await watch(page);
    for (const sel of ["#finder", "#steps", "#table", "#said"]) {
      await center(page, sel);
      expect(await moved(page, 3000), sel).toEqual([]);
    }
    const running = await page.evaluate(() => document.getAnimations().length);
    expect(running).toBe(0);
    await expect(page.locator("#live .hand")).toHaveCSS("opacity", "0");
  });
});

test("nothing is too small for a finger", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto("/");
  const small = await page.locator("a, button, summary").evaluateAll((els) =>
    els
      .filter((e) => {
        const { width, height } = e.getBoundingClientRect();
        // A link in a sentence is as high as its line.
        return width > 0 && height < 28 && !e.closest("[inert], p");
      })
      .map((e) => e.textContent),
  );
  expect(small).toEqual([]);
  await context.close();
});

test("the parts of the app are its own, and lie beside no style of the page's", () => {
  for (const part of [
    "sq-shell-search",
    "sq-shell-colors",
    "sq-shell-inspector",
    "sq-sort-offer",
    "sq-board",
    "sq-take",
  ]) {
    expect(HOME, part).toMatch(new RegExp(`class="[^"]*\\b${part}[ "]`));
  }
  // Every generated class has its rule in the page's own sheets.
  const css = [...HOME.matchAll(/href="(\/assets\/[^"]+\.css)"/g)]
    .map(([, path]) => readFileSync(new URL(`../dist${path}`, import.meta.url), "utf8"))
    .join("");
  const classes = [...HOME.matchAll(/ class="([^"]*)"/g)].flatMap(([, c = ""]) => c.split(" "));
  const made = new Set(classes.filter((c) => /^_[0-9a-z]+$/.test(c)));
  expect(made.size).toBeGreaterThan(10);
  expect([...made].filter((c) => !css.includes(`.${c}{`))).toEqual([]);
});
