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
  await expect(page.locator(".sq-agents")).toHaveAttribute("data-narrow", "");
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
  await expect(page.locator(".sq-agents")).toHaveAttribute("data-stacked", "");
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
  await expect(recent(page).getByRole("button", { name: "Try again" })).toBeVisible();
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
  await expect(page.locator(".sq-agents")).toHaveAttribute("data-narrow", "");
  await expect(page.locator(".sq-agents")).not.toHaveAttribute("data-stacked", /.*/);
  const row = page.locator(".sq-agents-app").filter({ hasText: "Moodboard" });
  const stack = await box(row.locator(".sq-agents-grow"));
  expect((await box(row.locator(".sq-agents-levels"))).x).toBeGreaterThan(stack.right);
  expect((await box(row.locator(".sq-agents-name"))).width).toBeGreaterThanOrEqual(119.5);
  await page.setViewportSize({ width: 284 + 514, height: 800 });
  await expect(page.locator(".sq-agents")).toHaveAttribute("data-stacked", "");
});

test("at 1280 the Agents page keeps its two columns and the card beside the intro", async ({
  page,
}) => {
  await open(page, "several-apps", 1280);
  await expect(paired(page).getByRole("listitem").first()).toBeVisible();
  await expect(page.locator(".sq-agents")).not.toHaveAttribute("data-narrow", /.*/);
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
  await expect(page.locator(".sq-activity-page")).toHaveAttribute("data-narrow", "");
  const lede = await box(page.locator(".sq-agents-lede"));
  const under = await box(filter);
  expect(under.y).toBeGreaterThanOrEqual(lede.bottom);
  expect(Math.abs(under.x - lede.x)).toBeLessThan(1);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".sq-activity-page")).not.toHaveAttribute("data-narrow", /.*/);
  expect((await box(filter)).x).toBeGreaterThan((await box(page.locator(".sq-agents-lede"))).right);
});
