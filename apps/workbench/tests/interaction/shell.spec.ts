import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { leftForTheMac } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The app shell end to end on the mock core, with real pointer and keyboard events, in WebKit and
// Chromium. Counts are read from the grid's aria-setsize (the query total) and the toasts.

// Every step waits on a condition, so these limits only bound a hang. Playwright's defaults (30 s
// a test, 5 s an assertion) are budgets that a loaded machine (load average 470 on 14 cores)
// spends on opening the story alone.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const STORY = "app-shell--playground";

async function total(page: Page): Promise<number> {
  return page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
}

/** A 2 x 2 PNG; `seed` changes one pixel so every file is new content. */
async function dropPng(page: Page, name: string, seed: number): Promise<void> {
  await page.evaluate(
    ([n, s]) => {
      const b64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      bytes[bytes.length - 20] = s as number;
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], n as string, { type: "image/png" }));
      const target = document.querySelector(".sq-grid") ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }),
        );
      }
    },
    [name, seed] as const,
  );
}

/**
 * Keeps toasts from leaving on their own timer (5 s), which a loaded machine can spend between a
 * toast appearing and the click on it. Uses the product's own rule: Base UI pauses toast timers
 * while the window is out of focus, as when the person has switched to another app. Its window
 * listeners exist only while a toast is shown, so the blur is sent on every frame that has one
 * (pausing twice is a no-op); a toast's timer cannot fire before the frame after it appears.
 */
async function holdToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hold = () => {
      if (document.querySelector(".sq-toast")) window.dispatchEvent(new FocusEvent("blur"));
      requestAnimationFrame(hold);
    };
    requestAnimationFrame(hold);
  });
}

/** The toast in front: not replaced by a newer one, not leaving, not marked by `markToastSeen`. */
const frontToast = (page: Page) => page.locator(`${FRONT_TOAST}:not([data-test-seen])`);

/** Marks the toast in front, so a later `settledToastButton` waits for a newer one. */
async function markToastSeen(page: Page): Promise<void> {
  await expect(frontToast(page)).toHaveCount(1);
  await frontToast(page).evaluate((el) => el.setAttribute("data-test-seen", ""));
}

/**
 * The action button of the toast in front, once that toast has finished rising in. These tests
 * are about what the button does, not the motion: on a loaded machine the entry (and the older
 * toast's exit) spans enough frames that Playwright finds the button "not stable". Waits on the
 * toast's own state (Base UI's starting style gone, no animation or transition running), never on
 * a time, and leaves the motion on.
 */
async function settledToastButton(page: Page, name: string): Promise<Locator> {
  const toast = frontToast(page);
  await expect(toast).toHaveCount(1);
  await expect
    .poll(() =>
      toast.evaluate(
        (el) =>
          !el.hasAttribute("data-starting-style") &&
          el.getAnimations({ subtree: true }).every((a) => a.playState !== "running"),
      ),
    )
    .toBe(true);
  return toast.getByRole("button", { name });
}

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("dropping a file adds an item that appears without a reload", async ({ page }) => {
  const before = await total(page);
  await dropPng(page, "dropped.png", 7);
  await expect(page.getByText("Added 1 item")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
  // The same file again is a duplicate, and says so.
  await dropPng(page, "again.png", 7);
  await expect(page.getByText("again.png is already in your library")).toBeVisible();
  expect(await total(page)).toBe(before + 1);
});

test("select, move to Trash, undo", async ({ page }) => {
  await holdToasts(page);
  const before = await total(page);
  const first = page.getByRole("option").first();
  await first.click();
  await expect(first).toHaveAttribute("aria-selected", "true");
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await expect(bar.getByText("1 selected")).toBeVisible();
  await page.keyboard.press("Delete");
  await expect(page.getByText("Moved 1 item to Trash")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before - 1);
  await (await settledToastButton(page, "Undo")).click();
  await expect.poll(() => total(page)).toBe(before);
});

test("Cmd+Z undoes this session's changes newest first, once each", async ({ page }) => {
  await holdToasts(page);
  const before = await total(page);
  const trashFirst = async () => {
    await page.getByRole("option").first().click();
    await page.keyboard.press("Delete");
  };
  await trashFirst();
  await expect.poll(() => total(page)).toBe(before - 1);
  await markToastSeen(page);
  await trashFirst();
  await expect.poll(() => total(page)).toBe(before - 2);
  // The newer change's toast Undo, then Cmd+Z reaches the older one, not the same one again.
  await (await settledToastButton(page, "Undo")).click();
  await expect.poll(() => total(page)).toBe(before - 1);
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => total(page)).toBe(before);
  // Nothing left to undo: a further Cmd+Z changes nothing.
  await page.keyboard.press("ControlOrMeta+z");
  // Guard: with nothing left to undo, Cmd+Z changes nothing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await total(page)).toBe(before);
});

test("Cmd+Z in a text field belongs to the field", async ({ page }) => {
  const before = await total(page);
  await page.getByRole("option").first().click();
  await page.keyboard.press("Delete");
  await expect.poll(() => total(page)).toBe(before - 1);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.focus();
  await page.keyboard.press("ControlOrMeta+z");
  // Guard: Cmd+Z in the search field undoes no change; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await total(page)).toBe(before - 1);
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => total(page)).toBe(before);
});

test("the selection bar moves items to the Trash and Escape clears the selection", async ({
  page,
}) => {
  const before = await total(page);
  await page.getByRole("option").nth(1).click();
  await page
    .getByRole("option")
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await expect(bar.getByText("2 selected")).toBeVisible();
  await bar.getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByText("Moved 2 items to Trash")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before - 2);
  await page.getByRole("option").first().click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-shell-selection")).not.toHaveAttribute("data-open");
});

test("search filters the view in place and clears", async ({ page }) => {
  const before = await total(page);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("ember");
  await expect.poll(() => total(page)).toBeLessThan(before);
  await search.fill("zzqx");
  await expect(page.getByText("No results for “zzqx”")).toBeVisible();
  await page.locator(".sq-shell-state").getByRole("button", { name: "Clear Search" }).click();
  await expect.poll(() => total(page)).toBe(before);
});

test("keyboard: modes, search, select all, Escape", async ({ page }) => {
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+2");
  await expect(page.getByRole("list", { name: "Collections" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+3");
  await expect(page.getByRole("heading", { name: "No boards yet" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name: "Boards" }),
  ).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeFocused();
  await page.getByRole("option").first().focus();
  // Control with Command is the Mac's: its full screen key is left for the menu bar.
  expect(await leftForTheMac(page, "f")).toBe(true);
  await expect(page.getByRole("option").first()).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  const n = await total(page);
  await expect(page.getByText(`${n} selected`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-shell-selection")).not.toHaveAttribute("data-open");
  // Arrows move focus between cards.
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("option", { selected: true })).toHaveCount(1);
});

test("an item added by another client appears", async ({ page }) => {
  const before = await total(page);
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", {
      inputs: [{ kind: "note", text: "from an agent" }],
    }),
  );
  await expect.poll(() => total(page)).toBe(before + 1);
});

test("the rail filters the grid; Enter opens the focused view and Escape closes it", async ({
  page,
}) => {
  const all = await total(page);
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await expect.poll(() => total(page)).toBeLessThan(all);
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect.poll(() => total(page)).toBe(all);
  await page.getByRole("option").first().focus();
  await page.keyboard.press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
});

test("the toolbar actions are one Tab stop", async ({ page }) => {
  const bar = page.getByRole("toolbar", { name: "Library actions" });
  const button = (name: string) => bar.getByRole("button", { name, exact: true });
  /** The names of the buttons Tab comes to. */
  const stops = () =>
    bar.evaluate((el) =>
      [...el.querySelectorAll("button")]
        .filter((b) => b.tabIndex === 0)
        .map((b) => b.getAttribute("aria-label") ?? b.textContent),
    );
  expect(await stops()).toHaveLength(1);
  await button("View").focus();
  expect(await stops()).toEqual(["View"]);
  await page.keyboard.press("End");
  await expect(button("Add")).toBeFocused();
  expect(await stops()).toEqual(["Add"]);
  // A button that goes with its page passes the stop on.
  await button("See Everything").focus();
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(button("See Everything")).toHaveCount(0);
  await expect.poll(stops).toHaveLength(1);
});

/** Pastes a PNG (and its name as text, as Finder does) with the event aimed at `selector`. */
async function pastePng(page: Page, selector: string, seed: number): Promise<void> {
  await page.evaluate(
    ([sel, s]) => {
      const b64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      bytes[bytes.length - 20] = s as number;
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], `pasted-${s}.png`, { type: "image/png" }));
      dt.setData("text/plain", `pasted-${s}.png`);
      const target = document.querySelector(sel as string) ?? document.body;
      target.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    },
    [selector, seed] as const,
  );
}

const focusInGrid = (page: Page) =>
  page.evaluate(() => !!document.activeElement?.closest(".sq-grid [role='option']"));

test("a paste into the search field belongs to the field; elsewhere it adds the file", async ({
  page,
}) => {
  const before = await total(page);
  await pastePng(page, "input[type='search']", 41);
  await pastePng(page, "body", 42);
  await expect(page.getByText("Added 1 item")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
  await expect(page.getByText("Added 1 item")).toHaveCount(1);
});

test("an action from the selection bar's keyboard leaves focus in the grid", async ({ page }) => {
  await page.getByRole("option").nth(1).click();
  const trash = page.getByRole("toolbar", { name: "Selection" }).getByRole("button", {
    name: "Move to Trash",
  });
  await expect(page.locator(".sq-shell-selection")).toHaveAttribute("data-open", "");
  await trash.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Moved 1 item to Trash")).toBeVisible();
  await expect(page.locator(".sq-shell-selection")).not.toHaveAttribute("data-open");
  await expect.poll(() => focusInGrid(page)).toBe(true);
});

test("closing the focused view from its title field returns focus to the grid", async ({
  page,
}) => {
  await page.getByRole("option").first().focus();
  await page.keyboard.press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  await inspector.getByRole("textbox", { name: "Title" }).focus();
  await page.keyboard.press("Escape"); // leaves the field
  await page.keyboard.press("Escape"); // closes the view
  await expect(inspector).toBeHidden();
  await expect.poll(() => focusInGrid(page)).toBe(true);
});

test("Delete in the focused view does not trash the selection behind it", async ({ page }) => {
  const before = await total(page);
  await page.getByRole("option").nth(2).click();
  await page.getByRole("option").nth(2).press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
  expect(await total(page)).toBe(before);
  await expect(
    page.getByRole("toolbar", { name: "Selection" }).getByText("1 selected"),
  ).toBeVisible();
});

test("after Select All, an item another client adds is not selected", async ({ page }) => {
  const before = await total(page);
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+a");
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await expect(bar.getByText(`${before} selected`)).toBeVisible();
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", {
      inputs: [{ kind: "note", text: "arrives while all are selected" }],
    }),
  );
  await expect.poll(() => total(page)).toBe(before + 1);
  await expect(bar.getByText(`${before} selected`)).toBeVisible();
});
