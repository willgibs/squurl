import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The command palette end to end on the mock core (App/Palette), with real keys, in WebKit and
// Chromium. The mock core can hold its answer for one text (`__paletteMock.hold`), so the order
// in which answers arrive is set by the test, not by the machine's speed.

const palette = (page: Page) => page.getByRole("dialog", { name: "Command Palette" });
const field = (page: Page) =>
  page.getByRole("combobox", { name: "Search items, collections, tags and commands" });
const group = (page: Page, name: string) =>
  palette(page).getByRole("listbox", { name: "Results" }).getByRole("group", { name });
const searches = (page: Page) => page.evaluate(() => window.__paletteMock?.searches() ?? []);
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

const saveTitles = (page: Page) =>
  group(page, "Items").locator(".sq-palette-title").allTextContents();

/** Waits until the saves shown are the core's answer for `text`. */
async function answered(page: Page, text: string): Promise<string[]> {
  const want = await page.evaluate((t) => window.__paletteMock?.titles(t) ?? [], text);
  expect(want.length).toBeGreaterThan(0);
  await expect.poll(() => saveTitles(page)).toEqual(want);
  return want;
}

async function open(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-palette--library");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("Cmd+K opens and closes it from a text field, and focus goes back there", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.click();
  await open(page);
  // Nothing is asked of the core until the person types.
  expect(await searches(page)).toEqual([]);
  await expect(field(page)).toHaveValue("");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeHidden();
  await expect(search).toBeFocused();
  await open(page);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(search).toBeFocused();
});

test("focus goes back to the card it was on", async ({ page }) => {
  const card = page.getByRole("option").first();
  await card.focus();
  await open(page);
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  // Keys in the palette never reach the grid behind it.
  await open(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-shell-selection")).not.toHaveAttribute("data-open");
});

test("the combobox points at the active row, and arrows move it", async ({ page }) => {
  await open(page);
  await page.keyboard.type("post");
  await answered(page, "post");
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute(
    "aria-activedescendant",
    (await first.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("ArrowDown");
  const second = palette(page).getByRole("option").nth(1);
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute(
    "aria-activedescendant",
    (await second.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("ArrowUp");
  await expect(first).toHaveAttribute("aria-selected", "true");
});

test("a save opens in the focused view, keyboard only", async ({ page }) => {
  await open(page);
  await page.keyboard.type("harbour");
  await answered(page, "harbour");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a save outside the current view opens after the library loads", async ({ page }) => {
  await page.getByRole("link", { name: "Trash" }).click();
  await open(page);
  await page.keyboard.type("harbour");
  await answered(page, "harbour");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "All" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a collection opens its view", async ({ page }) => {
  await open(page);
  await page.keyboard.type("posters");
  const row = group(page, "Collections").getByRole("option", { name: /Posters/ });
  await expect(row).toBeVisible();
  // Move down to it with the keys only.
  for (let i = 0; i < 12; i++) {
    if ((await row.getAttribute("aria-selected")) === "true") break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(row).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /Posters/ })).toHaveAttribute("aria-current", "page");
});

test("a tag narrows the library, and the search field says so with a way out", async ({ page }) => {
  const before = await total(page);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  const capsule = page.locator(".sq-shell-toolbar .sq-search");
  await open(page);
  await page.keyboard.type("grain");
  const row = group(page, "Tags").getByRole("option").first();
  await expect(row).toBeVisible();
  const count = Number(
    ((await row.textContent()) ?? "").match(/Tag · ([\d,]+) item/)?.[1]?.replace(/,/g, ""),
  );
  // Return on the tag row, keys only.
  for (let i = 0; i < 12; i++) {
    if ((await row.getAttribute("aria-selected")) === "true") break;
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect.poll(() => total(page)).toBe(count);
  expect(count).toBeLessThan(before);
  // Never hidden: the tag is a token in the search field, and the rail shows All.
  await expect(capsule.locator(".sq-tag")).toHaveText("grain");
  await expect(page.getByRole("link", { name: "All" })).toHaveAttribute("aria-current", "page");
  // Text search narrows within the tag; the token's remove button gives the library back and
  // keeps the text.
  await search.fill("zzqx");
  await capsule.getByRole("button", { name: "Remove tag grain" }).click();
  await expect(capsule.locator(".sq-tag")).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("zzqx");
  await search.fill("");
  await expect.poll(() => total(page)).toBe(before);
});

test("a long or hostile name is plain text on one line, cleaned, in rows and the token", async ({
  page,
}) => {
  // A bidi override, a zero-width space, markup and stacked combining marks, at full length.
  const hostile = `grain\u202E<img src=x onerror="window.__pwned=1">\u200B${"z\u0301\u0302\u0303\u0304".repeat(4)}${"w".repeat(80)}`;
  const tagged = await page.evaluate(async (name) => {
    const m = window.__paletteMock;
    if (!m) throw new Error("no mock");
    const q = (await m.call("items.query", { limit: 1 })) as { rows: [string][] };
    const id = q.rows[0]?.[0];
    await m.call("tags.add", { name: name.slice(0, 100), itemIds: [id] });
    await m.call("collections.create", { name: name.slice(0, 200) });
    return name.slice(0, 100);
  }, hostile);
  expect(tagged.length).toBe(100);
  await open(page);
  await page.keyboard.type("grain");
  const rows = palette(page).locator(".sq-palette-option");
  const hostileRows = rows.filter({ hasText: "<img" });
  await expect(hostileRows).toHaveCount(2);
  for (const row of await hostileRows.all()) {
    const box = await row.boundingBox();
    // A measure, compared to the hundredth of a pixel: layout can land at 47.9995.
    expect(box?.height).toBeCloseTo(48, 2);
    const text = (await row.locator(".sq-palette-title").textContent()) ?? "";
    expect(text).not.toMatch(/[\u202E\u200B]/u);
    expect(text).not.toMatch(/\p{M}{4}/u);
    // The title ends in an ellipsis inside the row, never past it.
    const fits = await row.evaluate((el) => {
      const t = el.querySelector<HTMLElement>(".sq-palette-title");
      return !!t && t.getBoundingClientRect().right <= el.getBoundingClientRect().right;
    });
    expect(fits).toBe(true);
  }
  expect(await palette(page).locator("img").count()).toBe(0);
  // The tag row: Return, then the token shows the same cleaned name, inside the capsule.
  const tagRow = group(page, "Tags").getByRole("option").filter({ hasText: "<img" });
  for (let i = 0; i < 16; i++) {
    if ((await tagRow.getAttribute("aria-selected")) === "true") break;
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  const capsule = page.locator(".sq-shell-toolbar .sq-search");
  const token = capsule.locator(".sq-tag");
  await expect(token).toContainText("<img");
  expect((await token.textContent()) ?? "").not.toMatch(/[\u202E\u200B]/u);
  const inside = await capsule.evaluate((el) => {
    const c = el.getBoundingClientRect();
    const t = el.querySelector(".sq-tag")?.getBoundingClientRect();
    const i = el.querySelector("input")?.getBoundingClientRect();
    return !!t && !!i && t.right <= c.right && i.width > 40 && t.height <= c.height;
  });
  expect(inside).toBe(true);
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
});

test("a command does what it says", async ({ page }) => {
  await open(page);
  await page.keyboard.type("go to collections");
  await expect(
    group(page, "Commands").getByRole("option", { name: "Go to Collections" }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Collections" })).toBeVisible();
  await open(page);
  await page.keyboard.type("search the");
  await expect(
    group(page, "Commands").getByRole("option", { name: /Search the Library/ }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeFocused();
});

test("an older answer never replaces a newer one", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("ha"));
  await page.keyboard.type("ha");
  await expect.poll(() => searches(page)).toContain("ha");
  await page.keyboard.type("rbour");
  const shown = await answered(page, "harbour");
  // The answer for "ha" arrives last, released at once.
  // Guard: the late answer must not replace the shown one; only its absence can be checked.
  await page.evaluate(() => window.__paletteMock?.release("ha"));
  await page.waitForTimeout(300);
  expect(await saveTitles(page)).toEqual(shown);
  await expect(field(page)).toHaveValue("harbour");
});

test("Return right after typing chooses from the answer to what was typed", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("go to collections"));
  await page.keyboard.type("go to collections");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await page.evaluate(() => window.__paletteMock?.release("go to collections"));
  await expect(page.getByRole("list", { name: "Collections" })).toBeVisible();
});

test("Return before the answer on a command that focuses something: it gets focus", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Trash" }).click();
  await open(page);
  await page.keyboard.type("go to collections");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Collections" })).toBeVisible();
  // From Collections, so the search field exists only once the choice has been rendered.
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("search the"));
  await page.keyboard.type("search the");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await page.evaluate(() => window.__paletteMock?.release("search the"));
  await expect(page.getByRole("searchbox", { name: "Search the Trash" })).toBeFocused();
});

test("no results says so, and input-method composition never chooses", async ({ page }) => {
  await open(page);
  await page.keyboard.type("zzqx");
  await expect(palette(page).getByText("No results for “zzqx”")).toBeVisible();
  await field(page).fill("go to collections");
  await expect(group(page, "Commands").getByRole("option")).toHaveCount(1);
  await field(page).evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
    ),
  );
  await expect(palette(page)).toBeVisible();
  await expect(page.getByRole("list", { name: "Collections" })).toHaveCount(0);
});

test("Return before the answer: the save opens and focus lands on its card, not behind", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.getByRole("searchbox", { name: "Search the library" }).click();
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("harbour"));
  await page.keyboard.type("harbour");
  await page.keyboard.press("Enter");
  // A slow core: past its patience the palette shows what it has without items, which is nothing
  // here, and the Return still waits for them.
  await expect(palette(page).getByRole("option")).toHaveCount(0);
  await expect(palette(page)).toBeVisible();
  await page.evaluate(() => window.__paletteMock?.release("harbour"));
  await expect(palette(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  // As with Return on a card: focus is never handed back to the search field after the choice
  // has moved it (which a choice made from inside an effect used to do), nor left in the palette.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  const where = await page.evaluate(() => ({
    search: document.activeElement?.getAttribute("aria-label") === "Search the library",
    palette: !!document.activeElement?.closest("[data-palette]"),
  }));
  expect(where).toEqual({ search: false, palette: false });
  expect(errors.filter((e) => /flushSync/.test(e))).toEqual([]);
});

test("a Return that waits for a slow answer is taken back by the arrows and by Escape", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("collections"));
  await page.keyboard.type("collections");
  await page.keyboard.press("Enter");
  // What needs no core shows meanwhile, and the Return pressed before it was there chooses none of it.
  const waiting = group(page, "Commands").getByRole("option");
  await expect(waiting.first()).toBeVisible();
  await expect(group(page, "Items")).toHaveCount(0);
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.evaluate(() => window.__paletteMock?.release("collections"));
  // Guard: the answer must open nothing now; only its absence can be checked.
  await page.waitForTimeout(400);
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Cmd+K over the focused view, then Escape twice: palette, then the view", async ({ page }) => {
  const card = page.getByRole("option").first();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await open(page);
  // The focused view's keys stay out of the palette's field.
  await page.keyboard.type("jk");
  await expect(field(page)).toHaveValue("jk");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Cmd+K with a menu open: the menu gives way, and focus comes back to the page", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "View", exact: true });
  await trigger.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await open(page);
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  // What had focus (a menu item) is gone: focus is somewhere that takes keys, never the body or
  // the closed palette.
  const where = await page.evaluate(() => {
    const a = document.activeElement;
    return { body: a === document.body, inPalette: !!a?.closest("[data-palette]") };
  });
  expect(where).toEqual({ body: false, inPalette: false });
});

test("Cmd+K does nothing while another modal (data-sq-modal) is open", async ({ page }) => {
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.setAttribute("data-sq-modal", "");
    d.id = "fake-modal";
    document.body.append(d);
  });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeHidden();
  await page.evaluate(() => document.getElementById("fake-modal")?.remove());
  await open(page);
});

test("closed, it is out of reach: no tab stop, no accessible node, no click taken", async ({
  page,
}) => {
  const layer = page.locator("[data-palette]");
  await expect(layer).toHaveAttribute("inert", "");
  await expect(page.getByRole("dialog", { name: "Command Palette" })).toHaveCount(0);
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await open(page);
  const box = await palette(page).boundingBox();
  await page.keyboard.press("Escape");
  // During the exit (still drawn), a point over the palette reaches the page behind it.
  const hit = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest("[data-palette]"),
    [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + 30] as const,
  );
  expect(hit).toBe(false);
  // Its layout box is fixed and out of flow: the page's scroll size is the same open or shut.
  const size = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.scrollHeight,
  ]);
  expect(size).toEqual([page.viewportSize()?.width, page.viewportSize()?.height]);
  // Tab from the search field never lands inside it.
  await page.getByRole("searchbox", { name: "Search the library" }).focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[data-palette]"))).toBe(
      false,
    );
  }
});

test("results: one status outside the list, options and groups only inside it", async ({
  page,
}) => {
  await open(page);
  const list = palette(page).getByRole("listbox", { name: "Results" });
  const status = palette(page).getByRole("status");
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText("");
  await page.keyboard.type("zzqx");
  await expect(status).toHaveText("No results for “zzqx”");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("post");
  await answered(page, "post");
  await expect(status).toHaveText("");
  const roles = await list.evaluate((el) =>
    [...el.children].map((c) => [
      c.getAttribute("role"),
      [...c.children].map((o) => o.getAttribute("role")).join(","),
    ]),
  );
  for (const [role, kids] of roles) {
    expect(role).toBe("group");
    expect(kids).toMatch(/^presentation(,option)+$/);
  }
});

test("reopening starts clean: empty field, first row active, nothing from last time", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.type("harbour");
  await answered(page, "harbour");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  // The first frame of the opening already shows no saves.
  const first = await page.evaluate(
    () =>
      new Promise<{ saves: number; value: string }>((r) =>
        requestAnimationFrame(() =>
          r({
            saves: document.querySelectorAll("[data-palette] [role='group']").length
              ? [...document.querySelectorAll("[data-palette] [role='group']")].filter((g) =>
                  g.textContent?.startsWith("Items"),
                ).length
              : 0,
            value: (document.querySelector("[data-palette] input") as HTMLInputElement).value,
          }),
        ),
      ),
  );
  expect(first).toEqual({ saves: 0, value: "" });
  await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
});

test("Reduce Motion: a short crossfade, no scale", async ({ page }) => {
  // The workbench forces the motion setting on the root (as the snapshot matrix does).
  await page.evaluate(() => {
    document.documentElement.dataset.motion = "reduce";
  });
  // The closed palette moves to the new setting with its own transition: wait for it to end.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== "running"),
  );
  await page.keyboard.press("ControlOrMeta+k");
  const style = await palette(page).evaluate((el) => {
    const cs = getComputedStyle(el);
    // Read while the opening plays: the scale it starts from is 1, so only opacity changes.
    return {
      from: getComputedStyle(document.documentElement)
        .getPropertyValue("--sq-scale-palette-from")
        .trim(),
      durations: cs.transitionDuration
        .split(",")
        .map((d) => Number.parseFloat(d) * (d.trim().endsWith("ms") ? 1 : 1000)),
      properties: cs.transitionProperty,
      transform: cs.transform,
    };
  });
  expect(Number(style.from)).toBe(1);
  expect(style.transform).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  expect(Math.max(...style.durations)).toBeLessThanOrEqual(120);
  expect(style.properties).toBe("transform, opacity");
});

test.describe("with the pairing panel", () => {
  const panel = (page: Page) => page.getByRole("alertdialog", { name: /wants to connect$/ });

  test("Cmd+K does nothing while the panel is open", async ({ page }) => {
    await openStory(page, "app-pairing--request");
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toBeHidden();
    await expect(panel(page)).toBeVisible();
  });

  test("a request that arrives while the palette is open shows above it", async ({ page }) => {
    await openStory(page, "app-pairing--idle");
    await open(page);
    await page.evaluate(() => window.__pairingMock?.ask("Claude Desktop"));
    await expect(panel(page)).toBeVisible();
    const onTop = await panel(page).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return !!hit && el.contains(hit);
    });
    expect(onTop).toBe(true);
    // It takes focus, so its keys are its own: Escape closes the panel, not the palette.
    await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await expect(palette(page)).toBeVisible();
  });
});

/** Rows that straddle the list's bottom edge above the footer (where it clips), and whether the
 * list overflows at all. */
const cutRows = (page: Page) =>
  palette(page)
    .getByRole("listbox", { name: "Results" })
    .evaluate((list) => {
      const r = list.getBoundingClientRect();
      const edge = r.top + list.clientTop + list.clientHeight;
      const cut = [...list.querySelectorAll(".sq-palette-option, .sq-palette-group")]
        .map((row) => ({ row, b: row.getBoundingClientRect() }))
        .filter(({ b }) => b.top < edge - 0.5 && b.bottom > edge + 0.5)
        .map(({ row }) => row.textContent?.trim() ?? "");
      return { overflows: list.scrollHeight > list.clientHeight + 1, cut };
    });

test("a long list ends on a whole row above the footer, at the window's smallest size too", async ({
  page,
}) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 720, height: 500 },
    { width: 900, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await open(page);
    await expect
      .poll(() => cutRows(page), `${size.width}×${size.height}`)
      .toEqual({
        overflows: true,
        cut: [],
      });
    // Down to the last row and back: the list still ends whole wherever it scrolls by key.
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
  }
  // The window made smaller while it is open: the list follows.
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await page.setViewportSize({ width: 1000, height: 560 });
  await expect.poll(() => cutRows(page)).toEqual({ overflows: true, cut: [] });
});

test("light, dark, appearance, theme and mode find the appearance commands, and one chooses it", async ({
  page,
}) => {
  const titles = () => group(page, "Commands").locator(".sq-palette-title").allTextContents();
  await open(page);
  await page.keyboard.type("light");
  await expect.poll(titles).toEqual(["Appearance: Light", "Appearance: System"]);
  await field(page).fill("dark");
  await expect.poll(titles).toEqual(["Appearance: Dark", "Appearance: System"]);
  for (const text of ["appearance", "theme"]) {
    await field(page).fill(text);
    await expect
      .poll(titles)
      .toEqual(["Appearance: System", "Appearance: Light", "Appearance: Dark"]);
  }
  await field(page).fill("mode");
  await expect(
    group(page, "Commands").getByRole("option", { name: /Appearance: Dark/ }),
  ).toBeVisible();
  await field(page).fill("dark");
  const dark = group(page, "Commands").getByRole("option", { name: /Appearance: Dark/ });
  await expect(dark).not.toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await open(page);
  await page.keyboard.type("appearance");
  await expect(dark).toHaveAttribute("aria-checked", "true");
  await expect(
    group(page, "Commands").getByRole("option", { name: /Appearance: System/ }),
  ).not.toHaveAttribute("aria-checked", "true");
});

test("color:red makes a Color chip through the same search the hex form uses; a word that is no color says what works", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.type("color:reddish");
  const hint = "“reddish” is not a color. Try a name like red, or six hex digits like 1E6FD9.";
  await expect(palette(page).getByText(hint)).toBeVisible();
  await expect(palette(page).getByText(/No results for/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  // The search bar's own empty result says the same.
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("color:reddish");
  await expect(page.locator(".sq-grid-wrap, .sq-shell").getByText(hint).first()).toBeVisible();
  await search.fill("");

  await open(page);
  await page.keyboard.type("color:red");
  await page.keyboard.press("Enter");
  const chip = palette(page).locator(".sq-shell-search-chip");
  // The toolbar's own Color chip: the color itself and the word it was asked for.
  await expect(chip).toHaveText("Red");
  await expect(chip.locator(".sq-shell-search-chip-swatch")).toHaveCSS(
    "background-color",
    "rgb(211, 47, 47)",
  );
  const run = palette(page).getByRole("option", { name: /^Show [\d,]+ items? in the library/ });
  await expect(run).toBeVisible();
  const shown = Number(
    (/Show ([\d,]+)/.exec((await run.textContent()) ?? "")?.[1] ?? "-1").replace(/,/g, ""),
  );
  expect(shown).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect.poll(() => total(page)).toBe(shown);
});

test("a color said in plain words is offered under the items, and shows what has it", async ({
  page,
}) => {
  const row = group(page, "Color").getByRole("option");
  await open(page);
  // Nothing is named so: the color is the only answer, and Return takes it.
  await page.keyboard.type("#d32f2f");
  await expect(row).toHaveText(/^D32F2F\s*Items with this color/);
  await expect(row.locator(".sq-palette-thumb")).toHaveCSS("background-color", "rgb(211, 47, 47)");
  await expect(palette(page).getByText(/No results for/)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  const chip = page.locator(".sq-shell-search .sq-shell-search-chip");
  await expect(chip.locator(".sq-shell-search-chip-swatch")).toHaveCSS(
    "background-color",
    "rgb(211, 47, 47)",
  );
  await expect.poll(() => total(page)).toBeGreaterThan(0);

  // With a color in the search already, a second one is not offered.
  await open(page);
  await page.keyboard.type("teal");
  await expect(
    group(page, "Commands")
      .or(palette(page).getByText(/No results for/))
      .first(),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a color beside other words keeps them in the search", async ({ page }) => {
  await open(page);
  await page.keyboard.type("red poster");
  const row = group(page, "Color").getByRole("option");
  await expect(row).toHaveText(/^Red\s*Items with this color and “poster”/);
  await row.click();
  await expect(palette(page)).toBeHidden();
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toHaveValue("poster");
  await expect(page.locator(".sq-shell-search .sq-shell-search-chip")).toHaveText("Red");
});

test("with a chip set, a color: that is no color says what works, not Show 0 items", async ({
  page,
}) => {
  const hint = "“reddish” is not a color. Try a name like red, or six hex digits like 1E6FD9.";
  const run = palette(page).getByRole("option", { name: /^Show [\d,]+ items? in/ });
  await open(page);
  await page.keyboard.type("color:red");
  await page.keyboard.press("Enter");
  await expect(palette(page).locator(".sq-shell-search-chip")).toHaveText("Red");
  await expect(run).toBeVisible();
  await page.keyboard.type("color:reddish");
  await expect(palette(page).getByText(hint)).toBeVisible();
  await expect(palette(page).getByRole("option")).toHaveCount(0);
  // The chip stays, and a color it can read brings the search's total back.
  await expect(palette(page).locator(".sq-shell-search-chip")).toHaveText("Red");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await expect(run).toBeVisible();
  await expect(palette(page).getByText(hint)).toHaveCount(0);
});
