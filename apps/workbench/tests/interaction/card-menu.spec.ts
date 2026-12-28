import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { atRest, openStory } from "../helpers/story.ts";

// The card's menu, complete (R17-3 A), and Move into, on the mock core with a recording stand-in
// for the Mac app's host: nothing reaches the pasteboard, Finder, an app or a share picker.

const PICTURE = "app-collections--item-menu-picture";
const toast = (page: Page, text: string | RegExp) =>
  page.locator(FRONT_TOAST).filter({ hasText: text });
const row = (page: Page, name: string | RegExp) =>
  page.getByRole("menu").getByRole("menuitem", { name, exact: typeof name === "string" });
const calls = (page: Page, command: string) =>
  page.evaluate(
    (c) => (window.__hostMock?.calls ?? []).filter(([k]) => k === c).map(([, v]) => v),
    command,
  );
const selectedId = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const card = document.querySelector<HTMLElement>(
      ".sq-grid [role='option'][aria-selected='true']",
    );
    return ctl && card ? String(ctl.rows.idAt(Number(card.dataset.idx))) : "";
  });

async function picture(page: Page): Promise<string> {
  await openStory(page, PICTURE);
  await expect(row(page, "Move to Trash")).toBeVisible();
  return selectedId(page);
}

test("one picture: each row asks the host once, for that save", async ({ page }) => {
  for (const [name, command] of [
    ["Quick Look", "quickLook"],
    ["Copy", "copyPicture"],
    ["Show in Finder", "reveal"],
    ["Open in Preview", "openFile"],
  ] as const) {
    const id = await picture(page);
    await row(page, name).click();
    await expect(page.getByRole("menu")).toBeHidden();
    await expect
      .poll(() => calls(page, command))
      .toEqual([command === "quickLook" ? `${id}@0` : id]);
  }
  const id = await picture(page);
  await row(page, "Share…").click();
  const [shared] = await calls(page, "share");
  expect(shared?.startsWith(`${id}||@`)).toBe(true);
});

test("a file that is not opened from Squurl: Show in Finder stands alone, and Space says so", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const check = setInterval(() => {
      if (!window.__hostMock) return;
      window.__hostMock.appName = false;
      clearInterval(check);
    });
  });
  await picture(page);
  await expect(row(page, "Show in Finder")).toBeVisible();
  await expect(row(page, /^Open in/)).toHaveCount(0);
  await expect(row(page, "Quick Look")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("Space");
  await expect(toast(page, "Quick Look does not show this file")).toBeVisible();
  expect(await calls(page, "quickLook")).toEqual([]);
});

test("a picture's menu has no Open: a double click and Return open it; a link's has the row", async ({
  page,
}) => {
  const card = page.locator(".sq-grid [role='option'][aria-selected='true']");
  const view = page.locator(".sq-morph");
  for (const open of [() => page.keyboard.press("Enter"), () => card.dblclick()]) {
    await picture(page);
    await expect(row(page, "Open")).toHaveCount(0);
    await expect(row(page, /./).first()).toHaveText(/^Quick Look/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(view).toBeHidden();
    await open();
    await expect(view).toBeVisible();
    await expect(page.locator(".sq-shell-inspector")).toBeVisible();
  }

  await openStory(page, "app-collections--item-menu-link");
  await row(page, "Open").click();
  await expect(page.locator(".sq-shell-inspector")).toBeVisible();
});

test("Rename…, Hide and Move to Trash do what the window already does", async ({ page }) => {
  await picture(page);
  await row(page, "Rename…").click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeFocused();
  const whole = await title.evaluate((t: HTMLTextAreaElement) => [
    t.selectionStart,
    t.selectionEnd,
    t.value.length,
  ]);
  expect(whole[0]).toBe(0);
  expect(whole[1]).toBe(whole[2]);

  await picture(page);
  await row(page, "Hide").click();
  await expect(toast(page, "Hid 1 item")).toBeVisible();

  await picture(page);
  await row(page, "Move to Trash").click();
  await expect(toast(page, "Moved 1 item to Trash")).toBeVisible();
});

test("a toast goes under an open menu, and comes back over the library after it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await picture(page);
  await row(page, "Hide").click();
  await expect(toast(page, "Hid 1 item")).toBeVisible();
  await expect(page.getByRole("menu")).toBeHidden();
  // The pointer on the toast holds its timer. The menu opens by the event alone, on a card of the
  // first row: there is room for it below, and it reaches down over the toast.
  await page.locator(FRONT_TOAST).hover();
  await page.evaluate((front) => {
    const t = document.querySelector(front)?.getBoundingClientRect();
    if (!t) return;
    const at = { clientX: t.left + 40, clientY: 230 };
    document
      .elementFromPoint(at.clientX, at.clientY)
      ?.dispatchEvent(
        new MouseEvent("contextmenu", { ...at, button: 2, bubbles: true, cancelable: true }),
      );
  }, FRONT_TOAST);
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  // At every point that both cover, the menu is in front.
  const shared = () =>
    page.evaluate((front) => {
      const t = document.querySelector(front)?.getBoundingClientRect();
      const m = document.querySelector("[role='menu']");
      const b = m?.getBoundingClientRect();
      if (!t || !m || !b) return "no toast or no menu";
      const x = (Math.max(t.left, b.left) + Math.min(t.right, b.right)) / 2;
      const y = (Math.max(t.top, b.top) + Math.min(t.bottom, b.bottom)) / 2;
      if (x < Math.max(t.left, b.left) || y < Math.max(t.top, b.top)) return "apart";
      const top = document.elementFromPoint(x, y);
      return m.contains(top) ? "the menu" : top?.closest(front) ? "the toast" : "neither";
    }, FRONT_TOAST);
  await expect.poll(shared).toBe("the menu");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const layer = (name: string) =>
    page.evaluate(
      (n) => Number(getComputedStyle(document.documentElement).getPropertyValue(n)),
      name,
    );
  await expect(page.locator(".sq-toast-viewport")).toHaveCSS(
    "z-index",
    String(await layer("--sq-layer-toast")),
  );
});

test("refusals say so in a toast", async ({ page }) => {
  await picture(page);
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.refuse = "copyPicture";
  });
  await row(page, "Copy").click();
  await expect(toast(page, "Could not copy")).toBeVisible();
  await picture(page);
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.refuse = "openFile";
  });
  await row(page, "Open in Preview").click();
  await expect(toast(page, "Could not open the file")).toBeVisible();
  await picture(page);
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.refuse = "reveal";
  });
  await row(page, "Show in Finder").click();
  await expect(toast(page, "Could not show the file in Finder")).toBeVisible();
});

test("Add to collection opens by pointer and by keyboard, and closes with ←", async ({ page }) => {
  await picture(page);
  await row(page, "Add to Collection").hover();
  const sub = page.getByRole("menu", { name: "Add to Collection" });
  await expect(sub.getByRole("menuitem", { name: "New Collection…" })).toBeVisible();
  await sub.getByRole("menuitemcheckbox", { name: "Swiss" }).click();
  await expect(toast(page, "Added 1 item to Swiss")).toBeVisible();

  await picture(page);
  const trigger = row(page, "Add to Collection");
  await trigger.focus();
  await page.keyboard.press("ArrowRight");
  await expect(sub).toBeVisible();
  await expect(sub.getByRole("menuitemcheckbox").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(sub).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("inside a collection its row is checked, and choosing it takes the save out", async ({
  page,
}) => {
  await openStory(page, "app-collections--item-menu");
  const here = page
    .getByRole("menu", { name: "Add to Collection" })
    .getByRole("menuitemcheckbox", { name: "Interiors" });
  await expect(here).toHaveAttribute("aria-checked", "true");
  await here.click();
  await expect(toast(page, "Removed 1 item from Interiors")).toBeVisible();
});

test("three selected: the label, Copy and Show in Finder for the three", async ({ page }) => {
  await openStory(page, "app-collections--item-menu-three");
  await expect(page.getByRole("menu").getByText("3 items")).toBeVisible();
  await expect(row(page, "Open")).toHaveCount(0);
  await expect(row(page, "Rename…")).toHaveCount(0);
  await row(page, "Show in Finder").click();
  await expect.poll(async () => (await calls(page, "revealItems"))[0]?.split(",").length).toBe(3);
});

test("Cmd+C copies the selection's files; links alone copy nothing", async ({ page }) => {
  await picture(page);
  const id = await selectedId(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => calls(page, "copyPicture")).toEqual([id]);

  await openStory(page, "app-collections--item-menu-link");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+c");
  // Guard: Cmd+C on a link copies no file; only its absence can be checked.
  await page.waitForTimeout(100);
  expect(await calls(page, "copyPicture")).toEqual([]);

  // In the focused view Cmd+C is not the grid's: it copies no file.
  await picture(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+c");
  // Guard: Cmd+C in the focused view copies no file; only its absence can be checked.
  await page.waitForTimeout(100);
  expect(await calls(page, "copyPicture")).toEqual([]);
});

test("Move into nests a collection and Top level takes it out, each with Undo", async ({
  page,
}) => {
  await openStory(page, "app-collections--move-into");
  const sub = page.getByRole("menu", { name: "Move Into" });
  await expect(sub.getByRole("menuitemcheckbox", { name: "Top Level" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await sub.getByRole("menuitemcheckbox", { name: "Interiors" }).click();
  await expect(toast(page, "Moved Swiss into Interiors")).toBeVisible();
  const parentOf = () =>
    page.evaluate(async () => {
      const client = window.__collectionsMock?.client;
      const list = (await client?.call("collections.list"))?.collections ?? [];
      const swiss = list.find((c) => c.name === "Swiss");
      return list.find((c) => c.id === swiss?.parentId)?.name ?? null;
    });
  await expect.poll(parentOf).toBe("Interiors");
  await toast(page, "Moved Swiss into Interiors").getByRole("button", { name: "Undo" }).click();
  await expect.poll(parentOf).toBe(null);

  // Nested again, then back to the top level from the menu.
  await openStory(page, "app-collections--move-into");
  // As in the first half: the submenu at rest before the click, or the pointer can arrive where
  // the entering submenu is not yet, and resting outside it closes it.
  const again = page.getByRole("menu", { name: "Move Into" });
  await expect(again.getByRole("menuitemcheckbox", { name: "Top Level" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await atRest(again);
  await again.getByRole("menuitemcheckbox", { name: "Posters" }).click();
  await expect.poll(parentOf).toBe("Posters");
  const swiss = page
    .getByRole("list", { name: "Collections" })
    .getByRole("link", { name: /^Swiss,/ });
  await swiss.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Move Into" }).click();
  const top = page
    .getByRole("menu", { name: "Move Into" })
    .getByRole("menuitemcheckbox", { name: "Top Level" });
  await expect(
    page
      .getByRole("menu", { name: "Move Into" })
      .getByRole("menuitemcheckbox", { name: "Posters" }),
  ).toHaveAttribute("aria-checked", "true");
  await atRest(page.getByRole("menu", { name: "Move Into" }));
  await top.click();
  await expect(toast(page, "Moved Swiss to the top level")).toBeVisible();
  await expect.poll(parentOf).toBe(null);
  // Undo puts it back in the collection it was in.
  await toast(page, "Moved Swiss to the top level").getByRole("button", { name: "Undo" }).click();
  await expect.poll(parentOf).toBe("Posters");
});

test("a collection that holds others has Move into dimmed", async ({ page }) => {
  await openStory(page, "app-collections--board");
  // The sample library nests Motion inside Typography.
  const typography = page
    .getByRole("list", { name: "Collections" })
    .getByRole("link", { name: /^Typography,/ });
  await typography.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Move Into" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("with more than 500 selected, Copy, Share… and Show in Finder say they took the first 500", async ({
  page,
}) => {
  await openStory(page, "app-collections--item-menu-many");
  await expect(row(page, "Move to Trash")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  const said = async (name: string, selected: string) => {
    const used = name.replace("…", "");
    await expect(
      toast(page, `${used} used the first 500 of ${selected} selected items`),
    ).toBeVisible();
  };
  await page.locator(".sq-grid [role='option']").first().focus();
  await page.keyboard.press("ControlOrMeta+a");
  const count = page.locator(".sq-shell-selection-count");
  await expect(count).toHaveText(/^([5-9]\d\d|1,\d{3}) selected$/);
  const selected = ((await count.textContent()) ?? "").replace(" selected", "");
  for (const name of ["Copy", "Share…", "Show in Finder"]) {
    await page.locator(".sq-grid [role='option']").first().click({ button: "right" });
    await row(page, new RegExp(`^${name}`)).click();
    await said(name, selected);
  }
});
