import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The Agents and Activity pages in a narrow window (lane AG1): below the page's measured width they
// read in one column, every paired app's name and line on one line; at 1280 they stand as drawn.

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("not laid out");
  return { ...b, right: b.x + b.width, bottom: b.y + b.height };
};

async function open(page: Page, story: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await openStory(page, `app-settings--${story}`);
}

const paired = (page: Page) => page.getByRole("region", { name: "Paired apps" });
const recent = (page: Page) => page.getByRole("region", { name: "Recent activity" });

/** Each element's height against one line of its own type, and whether its text is cut. */
async function lines(
  l: Locator,
): Promise<{ text: string; lines: number; cut: boolean; ends: boolean }[]> {
  return l.evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      const line = Number.parseFloat(s.lineHeight) || Number.parseFloat(s.fontSize) * 1.25;
      return {
        text: el.textContent ?? "",
        lines: Math.round(el.getBoundingClientRect().height / line),
        cut: el.scrollWidth > el.clientWidth && s.textOverflow === "ellipsis",
        // Would end in an ellipsis if it ran out of room: one line, never wrapped.
        ends: s.textOverflow === "ellipsis" && s.whiteSpace === "nowrap",
      };
    }),
  );
}

test("at 720 the Agents page is one column and each app's name and line are one line", async ({
  page,
}) => {
  await open(page, "agents-narrow", 720);
  const lede = await box(page.locator(".sq-agents-lede"));
  const card = await box(page.locator(".sq-agents-master"));
  expect(card.y).toBeGreaterThanOrEqual(lede.bottom);
  expect(Math.abs(card.width - lede.width)).toBeLessThan(1);
  await expect(paired(page).getByRole("listitem")).toHaveCount(5);
  expect((await box(recent(page))).y).toBeGreaterThanOrEqual((await box(paired(page))).bottom);
  // The twins keep their line above the rows.
  await expect(paired(page).locator(".sq-agents-twins")).toBeVisible();

  const rows = paired(page).locator(".sq-agents-app");
  const names = await lines(rows.locator(".sq-agents-name"));
  const subs = await lines(rows.locator(".sq-agents-sub"));
  for (const l of [...names, ...subs]) expect(l.lines, l.text).toBe(1);
  // The 40-character name ends in an ellipsis; every line under a name would, and the longest the
  // stories give (the twins') still reads whole with the control under it.
  expect(names.find((n) => n.text.startsWith("Moodboard"))?.cut).toBe(true);
  for (const l of [...names, ...subs]) expect(l.ends, l.text).toBe(true);
  const twin = subs.filter((s) => s.text.includes("paired"));
  expect(twin).toHaveLength(2);
  for (const s of twin) expect(s.cut, s.text).toBe(false);

  // Decision 3: beside the control the working app's name would keep under 120 px here, so the
  // control goes under the name and its line, left aligned with them; More stays at the right.
  const row = rows.filter({ hasText: "Moodboard" });
  const stack = await box(row.locator(".sq-agents-grow"));
  const levels = await box(row.locator(".sq-agents-levels"));
  const more = await box(row.getByRole("button", { name: /^More for / }));
  expect(levels.y).toBeGreaterThanOrEqual(stack.bottom);
  expect(Math.abs(levels.x - stack.x)).toBeLessThan(1);
  expect(more.x).toBeGreaterThan(stack.right);
  expect((await box(row.locator(".sq-agents-name"))).width).toBeGreaterThanOrEqual(120);
  const resume = await box(
    rows.filter({ hasText: "Cursor" }).getByRole("button", { name: /^Resume/ }),
  );
  expect(Math.abs(resume.x - stack.x)).toBeLessThan(1);
});

test("at 720 a feed that cannot be read, and no apps paired, stand under Paired apps", async ({
  page,
}) => {
  await open(page, "agents-narrow-feed-unreadable", 720);
  await expect(recent(page).getByRole("button", { name: "Try Again" })).toBeVisible();
  expect((await box(recent(page))).y).toBeGreaterThanOrEqual((await box(paired(page))).bottom);

  await open(page, "agents-narrow-no-apps", 720);
  await expect(paired(page).locator(".sq-agents-empty")).toBeVisible();
  expect((await box(recent(page))).y).toBeGreaterThanOrEqual((await box(paired(page))).bottom);
  const empty = await box(paired(page).locator(".sq-agents-empty"));
  expect(empty.width).toBeGreaterThan(400);
});

test("from 516 px of page the control stands beside the name, which keeps 120 px", async ({
  page,
}) => {
  // Settings' content is the window less 284 px.
  await open(page, "agents-narrow", 284 + 516);
  const row = page.locator(".sq-agents-app").filter({ hasText: "Moodboard" });
  const stack = await box(row.locator(".sq-agents-grow"));
  expect((await box(row.locator(".sq-agents-levels"))).x).toBeGreaterThan(stack.right);
  expect((await box(row.locator(".sq-agents-name"))).width).toBeGreaterThanOrEqual(119.5);
});

/**
 * Settings' page at each width in turn, read in the same script that set it: what the first frame
 * at that width shows. `columns` and `stacked` are the two folds; `cut` is how far the page runs
 * past its own right edge.
 */
const atWidths = (page: Page, widths: readonly number[]) =>
  page.evaluate((widths) => {
    const main = document.querySelector<HTMLElement>(".sq-settings-main");
    const own = document.querySelector<HTMLElement>(".sq-agents");
    if (!main || !own) throw new Error("Settings is not open");
    const around = main.getBoundingClientRect().width - own.getBoundingClientRect().width;
    return widths.map((width) => {
      main.style.width = `${width + around}px`;
      const header = own.querySelector(".sq-agents-header");
      const grid = own.querySelector(".sq-agents-columns");
      const app = own.querySelector(".sq-agents-app");
      return {
        width: own.getBoundingClientRect().width,
        header: header ? getComputedStyle(header).flexDirection : "",
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
        stacked: app ? getComputedStyle(app).display === "grid" : false,
        cut: Math.max(0, own.scrollWidth - own.clientWidth),
      };
    });
  }, widths);

test("the page folds in the layout that gives it its width, narrower and wider, with no frame cut off", async ({
  page,
}) => {
  await open(page, "agents-narrow", 1280);
  await expect(paired(page).getByRole("listitem")).toHaveCount(5);
  const two = { header: "row", columns: 2, stacked: false, cut: 0 };
  const one = { header: "column", columns: 1, stacked: false, cut: 0 };
  const stacked = { ...one, stacked: true };
  const narrower = [996, 916, 915.5, 516, 515.5, 436];
  const want = [two, two, one, one, stacked, stacked];
  expect(await atWidths(page, narrower)).toEqual(
    narrower.map((width, i) => ({ width, ...want[i] })),
  );
  const wider = [...narrower].reverse();
  expect(await atWidths(page, wider)).toEqual(
    wider.map((width, i) => ({ width, ...want[want.length - 1 - i] })),
  );
  // From one end to the other at once, as a window thrown to its narrowest.
  expect(await atWidths(page, [996, 436, 996])).toEqual([
    { width: 996, ...two },
    { width: 436, ...stacked },
    { width: 996, ...two },
  ]);
});

test("at 1280 the Agents page keeps its two columns and the card beside the intro", async ({
  page,
}) => {
  await open(page, "several-apps", 1280);
  await expect(paired(page).getByRole("listitem").first()).toBeVisible();
  expect((await box(page.locator(".sq-agents-master"))).x).toBeGreaterThan(
    (await box(page.locator(".sq-agents-lede"))).right,
  );
  expect((await box(recent(page))).x).toBeGreaterThan((await box(paired(page))).right);
});

test("the Activity page's Show filter goes under its intro at 720 and beside it at 1280", async ({
  page,
}) => {
  await open(page, "activity-narrow", 720);
  const filter = page.getByRole("group", { name: "Show" });
  await expect(filter).toBeVisible();
  const lede = await box(page.locator(".sq-agents-lede"));
  const under = await box(filter);
  expect(under.y).toBeGreaterThanOrEqual(lede.bottom);
  expect(Math.abs(under.x - lede.x)).toBeLessThan(1);

  // The page never grows past 916, the width from which the filter stands beside the intro.
  expect(await atWidths(page, [915.5, 916])).toMatchObject([
    { header: "column", cut: 0 },
    { header: "row", cut: 0 },
  ]);
  expect((await box(filter)).x).toBeGreaterThan((await box(page.locator(".sq-agents-lede"))).right);
});
