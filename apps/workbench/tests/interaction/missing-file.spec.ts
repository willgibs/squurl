import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A save whose file went missing (lane MF1). The stories' stand-in (src/shell/MissingFile.stories
// .tsx) answers `items.media` for originals with chosen saves in `missing`; the host is the fake
// one (src/shell/fakeHost.ts), which records each command and opens nothing.

test.describe.configure({ timeout: 180_000 });

const ONE = "The file for this save is missing.";
const PANEL = "The file for this save is missing. Add the same file again to put it back.";

const calls = (page: Page, name: string) =>
  page.evaluate(
    (n) => (window.__hostMock?.calls ?? []).filter(([c]) => c === n).map(([, v]) => v),
    name,
  );
const missingIds = (page: Page) =>
  page.evaluate(() => [...(window.__missingFiles?.ids ?? [])].map(String));
const idOf = (card: ReturnType<Page["locator"]>) =>
  card.evaluate((el) =>
    String(
      window.__squurlShell?.grid?.controller.rows.idAt(Number((el as HTMLElement).dataset.idx)),
    ),
  );
const toast = (page: Page, text: string) => page.locator(".sq-toast", { hasText: text });

test("a missing card is faded with its mark and its name says so; links and notes are never asked about", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const missing = page.locator(".sq-grid-card[data-missing]");
  await expect(missing).toHaveCount(3);
  await expect(missing.locator(".sq-grid-missing")).toHaveCount(3);
  for (const name of await missing.evaluateAll((els) => els.map((e) => e.ariaLabel ?? ""))) {
    expect(name).toMatch(/, file missing$/);
  }
  const img = missing.first().locator("img");
  await expect(img).toHaveCSS("filter", "grayscale(1)");
  await expect(img).toHaveCSS("opacity", "0.4");
  // A card whose file is there is drawn as built.
  await expect(page.locator(".sq-grid-card:not([data-missing]) .sq-grid-missing")).toHaveCount(0);
  const asked = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const kinds = (window.__missingFiles?.asked ?? [])
      .flat()
      .map((id) => ctl?.records?.get(id)?.kind);
    return {
      kinds: [...new Set(kinds)],
      most: Math.max(...(window.__missingFiles?.asked ?? []).map((a) => a.length)),
    };
  });
  expect(asked.kinds.every((k) => k === "image" || k === "gif" || k === "video")).toBe(true);
  expect(asked.most).toBeLessThanOrEqual(50);
});

test("the focused view shows the panel, and Move to Trash moves the save with Undo", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const [id] = await missingIds(page);
  const panel = page.locator(".sq-focus-failed");
  await expect(panel.getByRole("status")).toHaveText(PANEL);
  await expect(page.locator(".sq-morph-image")).toHaveAttribute("data-missing", "");
  // Zoom is off: the capsule's controls are dimmed and Cmd+1 changes nothing.
  await expect(page.getByRole("button", { name: "Zoom in" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await panel.getByRole("button", { name: "Move to Trash" }).click();
  const moved = toast(page, "Moved 1 item to Trash");
  await expect(moved).toBeVisible();
  await expect(page.locator(".sq-morph")).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate((i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never), id),
    )
    .toBe(-1);
  await moved.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() =>
      page.evaluate((i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never), id),
    )
    .toBeGreaterThanOrEqual(0);
});

test("a missing video shows this panel, never the one for a video that cannot be played", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-video");
  await expect(page.locator(".sq-focus-failed").getByRole("status")).toHaveText(PANEL);
  await expect(page.getByText("This video can’t be played here.")).toHaveCount(0);
  await expect(page.locator(".sq-focus-media-layer video")).toHaveCount(0);
});

test("the Inspector's File row says the file is missing, and its Show in Finder says why", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--inspector-details");
  const row = page.locator(".sq-shell-details > div", { hasText: "File" });
  await expect(row.locator("dd")).toContainText(/ · missing/);
  await row.getByRole("button", { name: "Show in Finder" }).click();
  await expect(toast(page, ONE)).toBeVisible();
  expect(await calls(page, "reveal")).toEqual([]);
});

test("Cmd+C, Space and the card's menu on one missing save say why and do nothing else", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const card = page.locator(".sq-grid-card[data-missing]").first();
  await card.click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(toast(page, ONE)).toBeVisible();
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  expect(await calls(page, "copyPicture")).toEqual([]);
  expect(await calls(page, "quickLook")).toEqual([]);
  await card.click({ button: "right" });
  for (const name of ["Quick Look", "Copy", "Share…", "Show in Finder"]) {
    const item = page.getByRole("menuitem", { name, exact: true });
    await expect(item).toHaveAttribute("aria-disabled", "true");
    await expect(item).toHaveAttribute("title", ONE);
  }
  await expect(page.getByRole("menuitem", { name: /^Open in / })).toHaveAttribute("title", ONE);
  await expect(page.getByRole("menuitem", { name: "Move to Trash" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("three selected with one missing: Copy and Quick Look act on the two whose files are there", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const gone = page.locator(".sq-grid-card[data-missing]").first();
  const there = page.locator(".sq-grid-card:not([data-missing])");
  await gone.click();
  await there.nth(0).click({ modifiers: ["ControlOrMeta"] });
  await there.nth(1).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("option", { selected: true })).toHaveCount(3);
  const goneId = await idOf(gone);
  const two = [await idOf(there.nth(0)), await idOf(there.nth(1))].sort();
  await page.keyboard.press("ControlOrMeta+c");
  await expect
    .poll(async () => (await calls(page, "copyPicture"))[0]?.split(",").sort())
    .toEqual(two);
  await page.keyboard.press("Space");
  await expect
    .poll(async () => (await calls(page, "quickLook"))[0]?.split("@")[0]?.split(",").sort())
    .toEqual(two);
  expect((await calls(page, "copyPicture"))[0]).not.toContain(goneId);
});

test("put back by adding it again: media.ready asks again, the card unfades and the toast says found", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const [id] = await missingIds(page);
  await page.evaluate((i) => {
    const m = window.__missingFiles;
    m?.ids.delete(i as never);
    m?.ready([i as never]);
  }, id);
  await expect(toast(page, "Found. Squurl copied it back into its library.")).toBeVisible();
  await expect(toast(page, "Found.").getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.locator(".sq-focus-failed")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).not.toHaveAttribute("data-missing", "");
  await expect(page.locator(".sq-grid-card[data-missing]")).toHaveCount(0);
});
