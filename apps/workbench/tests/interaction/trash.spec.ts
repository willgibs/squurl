import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { doubleClick, still } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// The Trash (board R11-1, A, as chosen): Delete Forever and Empty Trash ask first, send one
// command, and say what went in a toast with no Undo. The story fills the Trash with 13 items.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-trash--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/** The ids the grid shows, and those selected. */
const grid = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return { rows: [] as string[], selected: [] as string[] };
    const rows = [...Array(ctl.rows.count).keys()].map((i) => String(ctl.rows.idAt(i)));
    return { rows, selected: ctl.selection.toArray(ctl.selection.set).map(String) };
  });

const calls = (page: Page, command: string) =>
  page.evaluate((c) => window.__trashMock?.calls.filter((x) => x === c).length ?? -1, command);

const setHook = (page: Page, hook: "hold" | "refuse", command: string | null) =>
  page.evaluate(
    ([h, c]) => {
      const m = window.__trashMock;
      if (m) m[h as "hold" | "refuse"] = c;
    },
    [hook, command] as const,
  );

const bar = (page: Page) => page.locator(".sq-shell-selection[data-open]");

/** Opens the Delete Forever question from the selection bar and checks Cancel holds focus. */
async function askDelete(page: Page, title = "Delete 3 items forever?"): Promise<Locator> {
  await bar(page).getByRole("button", { name: "Delete Forever…" }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("This cannot be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  return dialog;
}

test("the line, and days left on a card only while it is hovered", async ({ page }) => {
  await open(page, "open");
  await expect(page.getByText("Items in the Trash are deleted after 30 days.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Empty Trash…" })).toBeVisible();
  const moved = await page.evaluate(() => window.__trashMock?.moved[0] ?? "");
  const idx = (await grid(page)).rows.indexOf(moved);
  const card = page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
  const caption = card.locator(".sq-grid-caption");
  await expect(caption).toHaveText("12 days left");
  await expect(caption).toHaveCSS("opacity", "0");
  await card.hover();
  await expect(caption).toHaveCSS("opacity", "1");
  await page.mouse.move(640, 790);
  await expect(caption).toHaveCSS("opacity", "0");
  // The person moved it: the days only, on one line.
  await expect(caption.locator(".sq-grid-caption-line")).toHaveCount(0);
});

// Every backdrop-filter is a compositing layer, and a grid holds hundreds of cards.
test("a card's hover chip blurs only while it shows", async ({ page }) => {
  await open(page, "open");
  const moved = await page.evaluate(() => window.__trashMock?.moved[0] ?? "");
  const idx = (await grid(page)).rows.indexOf(moved);
  const card = page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
  const blur = () =>
    card.locator(".sq-grid-caption").evaluate((el) => {
      const s = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      return s.backdropFilter || s.webkitBackdropFilter || "";
    });
  await page.mouse.move(640, 790);
  await expect.poll(blur).toBe("none");
  await card.hover();
  await expect.poll(blur).toContain("blur(30px)");
  await page.mouse.move(640, 790);
  await expect.poll(blur).toBe("none");
});

test("a card an agent moved names the app over its days left (board R13-2 w1)", async ({
  page,
}) => {
  await open(page, "moved-by-an-app");
  const moved = await page.evaluate(() => window.__trashMock?.moved[0] ?? "");
  const idx = (await grid(page)).rows.indexOf(moved);
  const card = page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
  const lines = card.locator(".sq-grid-caption .sq-grid-caption-line");
  await expect(lines).toHaveText(["\u2068Claude Desktop\u2069 moved this", "12 days left"]);
  await expect(lines.first().locator(".sq-agent-mark")).toHaveCount(1);
  await card.hover();
  await expect(card.locator(".sq-grid-caption")).toHaveCSS("opacity", "1");
  // Both lines sit inside the card.
  const [box, chip] = await Promise.all([
    card.boundingBox(),
    card.locator(".sq-grid-caption").boundingBox(),
  ]);
  expect(chip && box && chip.y + chip.height <= box.y + box.height).toBe(true);
  // Shown on keyboard focus too, as the one-line caption is.
  await page.mouse.move(640, 790);
  await expect(card.locator(".sq-grid-caption")).toHaveCSS("opacity", "0");
  await page.keyboard.press("Shift");
  await card.focus();
  await expect(card.locator(".sq-grid-caption")).toHaveCSS("opacity", "1");
});

test("Delete Forever: the cards leave once the core has deleted them, with no Undo", async ({
  page,
}) => {
  await open(page, "selection");
  const { selected } = await grid(page);
  expect(selected).toHaveLength(3);
  // Restore and Delete Forever… only: no Hide, Tag or Add to collection.
  const offered = await bar(page)
    .getByRole("button")
    .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent));
  expect(offered).toEqual(["Clear Selection", "Restore", "Delete Forever…"]);
  await setHook(page, "hold", "items.deleteForever");
  const dialog = await askDelete(page);
  await expect(dialog).toContainText(
    "They leave your library and this Mac, and every collection they were in.",
  );
  // Nothing leaves before the core answers: every change of the grid's rows is watched, so a
  // card that left and came back with the next read is seen too.
  await page.evaluate((ids) => {
    const ctl = window.__squurlShell?.grid?.controller;
    const w = window as unknown as { leftEarly?: boolean; stopWatching?: () => void };
    w.leftEarly = false;
    if (!ctl) return;
    w.stopWatching = ctl.subscribe(() => {
      const shown = new Set([...Array(ctl.rows.count).keys()].map((i) => String(ctl.rows.idAt(i))));
      if (ids.some((id) => !shown.has(id))) w.leftEarly = true;
    });
  }, selected);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => calls(page, "items.deleteForever")).toBe(1);
  expect((await grid(page)).rows).toEqual(expect.arrayContaining(selected));
  const leftEarly = await page.evaluate(() => {
    const w = window as unknown as { leftEarly?: boolean; stopWatching?: () => void };
    w.stopWatching?.();
    return w.leftEarly;
  });
  expect(leftEarly).toBe(false);
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect
    .poll(async () => (await grid(page)).rows.filter((id) => selected.includes(id)))
    .toEqual([]);
  const toast = page.locator(".sq-toast", { hasText: "Deleted 3 items forever" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  // Cmd+Z has nothing to take back: no undo is sent and the items stay gone.
  // The answered question hands focus to the grid (its tab-stop card).
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-grid")))
    .toBe(true);
  await page.keyboard.press("Meta+z");
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  expect(await calls(page, "history.undo")).toBe(0);
  expect((await grid(page)).rows.filter((id) => selected.includes(id))).toEqual([]);
  const gone = await page.evaluate(
    (ids) => ids.filter((id) => window.__trashMock?.library.tables.item.has(id as never)),
    selected,
  );
  expect(gone).toEqual([]);
});

test("Cancel, Escape and Return on the open question change nothing", async ({ page }) => {
  await open(page, "selection");
  const before = await grid(page);
  let dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  dialog = await askDelete(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  dialog = await askDelete(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await calls(page, "items.deleteForever")).toBe(0);
  expect(await grid(page)).toEqual(before);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a double click on Delete Forever sends one command", async ({ page }) => {
  await open(page, "selection");
  await setHook(page, "hold", "items.deleteForever");
  const dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).dblclick();
  await expect(dialog).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.locator(".sq-toast", { hasText: "Deleted 3 items forever" })).toBeVisible();
  expect(await calls(page, "items.deleteForever")).toBe(1);
  await expect(page.locator(".sq-toast")).toHaveCount(1);
});

test("a double click on Delete Forever… in a card's menu asks, and answers nothing", async ({
  page,
}) => {
  await open(page, "selection");
  const ask = await askDelete(page);
  const answer = await ask
    .getByRole("button", { name: "Delete Forever", exact: true })
    .boundingBox();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  // The menu is opened so that its row lies where the question's button comes.
  const card = page.locator(".sq-shell-grid [role='option'][aria-selected='true']").first();
  const row = page.getByRole("menuitem", { name: "Delete Forever…" });
  const middle = (b: { x: number; y: number; width: number; height: number } | null) => {
    if (!b) throw new Error("not on the page");
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const to = middle(answer);
  const at = { x: to.x - 80, y: to.y - 60 };
  let off = 0;
  for (let tries = 0; tries < 4; tries++) {
    await card.evaluate(
      (el, { x, y }) =>
        el.dispatchEvent(
          new MouseEvent("contextmenu", {
            clientX: x,
            clientY: y,
            button: 2,
            bubbles: true,
            cancelable: true,
          }),
        ),
      at,
    );
    await expect(row).toBeVisible();
    await still(page, "[role='menu']");
    const now = middle(await row.boundingBox());
    off = Math.hypot(to.x - now.x, to.y - now.y);
    if (off < 4) break;
    at.x += to.x - now.x;
    at.y += to.y - now.y;
    await page.keyboard.press("Escape");
    await expect(row).toBeHidden();
  }
  expect(off).toBeLessThan(4);
  await doubleClick(page, row);
  await expect(ask).toBeVisible();
  // Guard: the question still stands, and nothing was deleted; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(ask).toBeVisible();
  expect(await calls(page, "items.deleteForever")).toBe(0);
  await ask.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(ask).toBeHidden();
  await expect.poll(() => calls(page, "items.deleteForever")).toBe(1);
});

test("Empty Trash asks, deletes everything, says how many and shows the empty Trash", async ({
  page,
}) => {
  await open(page, "open");
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(dialog).toContainText(
    "All 13 items in the Trash will be deleted forever, including any an app moved there.",
  );
  await expect(dialog.getByText("This cannot be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  const toast = page.locator(".sq-toast", { hasText: "Deleted 13 items forever" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  await expect(page.getByText("Items you move to the Trash wait here for 30 days.")).toBeVisible();
  await expect(page.locator(".sq-shell-view-line")).toHaveCount(0);
  expect(await calls(page, "items.emptyTrash")).toBe(1);
});

test("a refusal leaves every card in place and says why", async ({ page }) => {
  await open(page, "selection");
  const before = await grid(page);
  await setHook(page, "refuse", "items.deleteForever");
  const dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(
    page.locator(".sq-toast", {
      hasText: "Could not delete 3 items: items.deleteForever needs the destroy scope",
    }),
  ).toBeVisible();
  expect((await grid(page)).rows).toEqual(before.rows);
});

test("the card menu offers Restore, Delete Forever…, Open and Copy link address", async ({
  page,
}) => {
  await open(page, "card-menu");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Restore",
    "Delete Forever…",
    "Open",
    "Copy Link Address",
  ]);
  const title = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const id = ctl?.selection.toArray(ctl.selection.set)[0];
    return id === undefined ? "" : (ctl?.records?.get(id)?.title ?? "");
  });
  await menu.getByRole("menuitem", { name: "Delete Forever…" }).click();
  const name = title ? `Delete “\u2068${title}\u2069” forever?` : "Delete this item forever?";
  await expect(page.getByRole("dialog", { name })).toBeVisible();
});

test("Open in the card menu shows the item, whose Inspector says how long it stays and restores it", async ({
  page,
}) => {
  await open(page, "card-menu");
  await page.getByRole("menu").getByRole("menuitem", { name: "Open", exact: true }).click();
  const view = page.getByRole("dialog").filter({ has: page.locator(".sq-focus-stage") });
  await expect(view).toBeVisible();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("textbox", { name: "Title" })).toBeVisible();
  // The way back is offered; what cannot be undone never is.
  for (const name of [/delete/i, /trash/i])
    await expect(view.getByRole("button", { name })).toHaveCount(0);
  await expect(inspector).toContainText(/In the Trash, \d+ days left/);
  const before = (await grid(page)).rows;
  await inspector.getByRole("button", { name: "Restore" }).dblclick();
  await expect(view).toHaveCount(0);
  await expect(page.locator(".sq-toast", { hasText: "Restored 1 item" })).toBeVisible();
  await expect.poll(async () => (await grid(page)).rows.length).toBe(before.length - 1);
});

test("items the thirty-day rule deletes leave without a toast", async ({ page }) => {
  await open(page, "open");
  await page.evaluate(() => {
    // Any toast, however briefly it shows, is seen.
    new MutationObserver(() => {
      if (document.querySelector(".sq-toast")) document.body.dataset.toastSeen = "";
    }).observe(document.body, { childList: true, subtree: true });
    const lib = window.__trashMock?.library;
    lib?.advanceClock(13 * 86_400_000);
    lib?.expire();
  });
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  expect(await page.evaluate(() => "toastSeen" in document.body.dataset)).toBe(false);
});

/** Opens the Empty Trash question from the line and checks Cancel holds focus. */
async function askEmpty(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("This cannot be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  return dialog;
}

test("emptied by keys, focus goes to the Trash in the sidebar and shows there", async ({
  page,
}) => {
  await open(page, "open");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  const trash = page.locator(".sq-shell-rail a[href='#trash']");
  await expect(trash).toBeFocused();
  expect(await trash.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
});

test("emptied with the sidebar hidden, focus goes to the search field", async ({ page }) => {
  await open(page, "open");
  await page.getByRole("button", { name: "Hide Sidebar" }).click();
  await expect(page.locator(".sq-shell[data-rail-hidden]")).toHaveCount(1);
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  await expect(page.getByRole("searchbox").or(page.getByRole("combobox")).first()).toBeFocused();
});

test("Cancel, Escape and Return on the Empty Trash question change nothing", async ({ page }) => {
  await open(page, "open");
  const before = await grid(page);
  let dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  dialog = await askEmpty(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  dialog = await askEmpty(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await calls(page, "items.emptyTrash")).toBe(0);
  expect(await grid(page)).toEqual(before);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a double click on Empty Trash sends one command", async ({ page }) => {
  await open(page, "open");
  await setHook(page, "hold", "items.emptyTrash");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).dblclick();
  await expect(dialog).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.locator(".sq-toast", { hasText: "Deleted 13 items forever" })).toBeVisible();
  expect(await calls(page, "items.emptyTrash")).toBe(1);
  await expect(page.locator(".sq-toast")).toHaveCount(1);
});

test("a refused Empty Trash leaves every card in place and says why", async ({ page }) => {
  await open(page, "open");
  const before = await grid(page);
  await setHook(page, "refuse", "items.emptyTrash");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(
    page.locator(".sq-toast", {
      hasText: "Could not empty the Trash: items.emptyTrash needs the destroy scope",
    }),
  ).toBeVisible();
  expect((await grid(page)).rows).toEqual(before.rows);
  await expect(page.locator(".sq-shell-view-line")).toContainText("deleted after 30 days");
});

test("a deletion that stops halfway says what is left, and shows it", async ({ page }) => {
  await open(page, "open");
  const before = await grid(page);
  const stop = (command: string, gone: string[]) =>
    page.evaluate(
      ([c, ids]) => {
        const m = window.__trashMock;
        if (m) m.fail = { command: c, message: `${c} failed inside the core`, gone: ids as never };
      },
      [command, gone] as const,
    );
  await stop("items.emptyTrash", before.rows.slice(0, 10));
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  const toast = (hasText: string) => page.locator(".sq-toast", { hasText });
  await expect(
    toast("Not everything could be deleted: 3 items are still in the Trash."),
  ).toBeVisible();
  await expect.poll(async () => (await grid(page)).rows).toEqual(before.rows.slice(10));
});

const line = (page: Page) => page.locator(".sq-shell-view-line");
const release = async (page: Page) => {
  await page.evaluate(() => window.__trashMock?.release());
};
/** Deletes so many of the Trash while Empty Trash is held, as the core does a large one in parts. */
const part = (page: Page, count: number) =>
  page.evaluate((n) => window.__trashMock?.part(n), count);

test("a long emptying counts down in the Trash's line, wherever the person is meanwhile", async ({
  page,
}) => {
  await open(page, "open");
  await setHook(page, "hold", "items.emptyTrash");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(line(page)).toHaveText("Emptying the Trash: 13 items left.");
  // It is under way: there is nothing more to ask for.
  await expect(page.getByRole("button", { name: "Empty Trash…" })).toHaveCount(0);
  await part(page, 5);
  await expect(line(page)).toHaveText("Emptying the Trash: 8 items left.");
  await expect.poll(async () => (await grid(page)).rows.length).toBe(8);

  await page.locator(".sq-shell-rail a[href='#all']").click();
  await expect(line(page)).toHaveCount(0);
  await part(page, 3);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  await page.locator(".sq-shell-rail a[href='#trash']").click();
  await expect(line(page)).toHaveText("Emptying the Trash: 5 items left.");

  await release(page);
  await expect(page.locator(".sq-toast", { hasText: "Deleted 13 items forever" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});

test("a long deletion of a selection says how much of it is left, and gives the line back", async ({
  page,
}) => {
  await open(page, "selection");
  await setHook(page, "hold", "items.deleteForever");
  let dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(line(page)).toHaveText("Deleting forever: 3 items left.");
  await release(page);
  await expect(page.locator(".sq-toast", { hasText: "Deleted 3 items forever" })).toBeVisible();
  await expect(line(page)).toContainText("deleted after 30 days");

  // One that fails halfway does too, and says what is left as a short one does.
  const { rows } = await grid(page);
  expect(rows).toHaveLength(10);
  await setHook(page, "hold", "items.emptyTrash");
  dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(line(page)).toHaveText("Emptying the Trash: 10 items left.");
  await page.evaluate(
    (ids) => {
      const m = window.__trashMock;
      const gone = ids as never;
      if (m) m.fail = { command: "items.emptyTrash", message: "stopped", gone };
    },
    rows.slice(0, 6),
  );
  await release(page);
  await expect(
    page.locator(".sq-toast", {
      hasText: "Not everything could be deleted: 4 items are still in the Trash.",
    }),
  ).toBeVisible();
  await expect(line(page)).toContainText("deleted after 30 days");
  await expect(page.getByRole("button", { name: "Empty Trash…" })).toBeVisible();
});

test("a deletion done within half a second shows nothing but its toast", async ({ page }) => {
  await open(page, "open");
  await askEmpty(page);
  const early = await page.evaluate(async () => {
    const seen = { at: 0 };
    const look = () => {
      if (!seen.at && document.querySelector(".sq-shell-deleting")) seen.at = performance.now();
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
    const start = performance.now();
    const buttons = document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button");
    [...buttons].find((b) => b.textContent === "Empty Trash")?.click();
    while (!document.querySelector(".sq-toast")) await new Promise(requestAnimationFrame);
    // A machine that took longer over it may show the line, but not before its time.
    return seen.at > 0 && seen.at - start < 500;
  });
  expect(early).toBe(false);
});

test("a held Return on either question's action sends one command", async ({ page }) => {
  await open(page, "selection");
  await setHook(page, "hold", "items.deleteForever");
  const del = await askDelete(page);
  await del.getByRole("button", { name: "Delete Forever", exact: true }).focus();
  // The first keydown presses the button; the rest repeat, as a held key does.
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(del).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.locator(".sq-toast", { hasText: "Deleted 3 items forever" })).toBeVisible();
  expect(await calls(page, "items.deleteForever")).toBe(1);
  // The repeats did not open the card that took focus.
  await expect(page.locator(".sq-focus-stage")).toHaveCount(0);

  await setHook(page, "hold", "items.emptyTrash");
  const empty = await askEmpty(page);
  await empty.getByRole("button", { name: "Empty Trash", exact: true }).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(empty).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  expect(await calls(page, "items.emptyTrash")).toBe(1);
});

/** Where focus is: "body", "grid" (a card or the empty grid), or the focused control's name. */
const focusAt = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return "body";
    if (a.closest(".sq-shell-grid")) return "grid";
    return a.getAttribute("aria-label") ?? a.textContent ?? a.tagName;
  });

test("Cancel and Escape give focus back to what asked", async ({ page }) => {
  await open(page, "selection");
  const fromBar = bar(page).getByRole("button", { name: "Delete Forever…" });
  let dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(fromBar).toBeFocused();
  dialog = await askDelete(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(fromBar).toBeFocused();

  const fromLine = page.getByRole("button", { name: "Empty Trash…" });
  dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(fromLine).toBeFocused();
  dialog = await askEmpty(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(fromLine).toBeFocused();

  // From the card menu: back to the card.
  await page.locator(".sq-shell-grid [role='option'][data-idx='0']").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Delete Forever…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect.poll(() => focusAt(page)).toBe("grid");
});

test("focus stays in the grid when Restore or Delete Forever take the focused card; Empty Trash gives it to the Trash row", async ({
  page,
}) => {
  await open(page, "selection");
  const { rows, selected } = await grid(page);
  // Restore, from the bar by keyboard.
  await bar(page).getByRole("button", { name: "Restore" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await grid(page)).rows.length).toBe(rows.length - selected.length);
  await expect.poll(() => focusAt(page)).toBe("grid");
  // Delete Forever, from the card menu by keyboard, on the focused card.
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menu").getByRole("menuitem", { name: "Delete Forever…" }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  // (WebKit's Tab skips buttons unless the Mac's keyboard navigation is on: focus it directly.)
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).press("Enter");
  await expect
    .poll(async () => (await grid(page)).rows.length)
    .toBe(rows.length - selected.length - 1);
  await expect.poll(() => focusAt(page)).toBe("grid");
  // Empty Trash, by keyboard: every card goes.
  await page.getByRole("button", { name: "Empty Trash…" }).press("Enter");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  // The empty grid has nothing to show focus on (lane FC1).
  await expect(page.locator(".sq-shell-rail a[href='#trash']")).toBeFocused();
});

test("a failure says why on one line, whatever the core's message holds", async ({ page }) => {
  await open(page, "selection");
  const before = await grid(page);
  // Control and invisible characters, a direction override, look-alikes, 5,000 characters.
  const hostile = `\u0007\u202Enepo\u200B\u2060 \u0440\u0430ypal ${"x ".repeat(2500)}`;
  await page.evaluate((message) => {
    const m = window.__trashMock;
    if (m) m.fail = { command: "items.deleteForever", message };
  }, hostile);
  const dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  const lead = "Could not delete 3 items: ";
  const title = page.locator(".sq-toast .sq-toast-title", { hasText: lead.trim() });
  await expect(title).toBeVisible();
  const read = await title.evaluate((el, start) => {
    const text = el.firstChild;
    const box = el.getBoundingClientRect();
    if (!text || text.nodeType !== Node.TEXT_NODE) return null;
    const range = document.createRange();
    range.selectNodeContents(text);
    const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
    // The sentence's own words, letter by letter, left to right.
    const xs: number[] = [];
    for (let i = 0; i < start.length; i++) {
      if (start[i] === " ") continue;
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      xs.push(range.getBoundingClientRect().left);
    }
    return {
      lines: tops.size,
      inOrder: xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0)),
      inWindow: box.left >= 0 && box.right <= window.innerWidth,
      starts: (el.textContent ?? "").startsWith(start),
    };
  }, lead);
  expect(read).toEqual({ lines: 1, inOrder: true, inWindow: true, starts: true });
  expect((await grid(page)).rows).toEqual(before.rows);
});

test("the Trash's toolbar has no Add; its search stays, and Add is back in the library (looks pass, fault 7)", async ({
  page,
}) => {
  await open(page, "open");
  const toolbar = page.getByRole("region", { name: "Toolbar" });
  await expect(toolbar.locator("input[aria-label='Search this view']")).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "View", exact: true })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  // Nor the divider that stood before it.
  await expect(toolbar.locator(".sq-toolbar-actions .sq-divider-v")).toHaveCount(0);
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(toolbar.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await expect(toolbar.locator(".sq-toolbar-actions .sq-divider-v")).toHaveCount(1);
});
