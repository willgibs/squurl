import { expect as baseExpect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { doubleClick, hold, still } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// What a person does in one go is undone in one go, with the toast's button and with Command Z:
// 205 files dropped at once take two calls to add, and one to undo, all of them or none.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const FILES = 205;

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

declare global {
  interface Window {
    /** What the page sent since the test began, and what holds an undo back. */
    __undoSpec?: { sent: string[]; held: Promise<void> | null; release: () => void };
  }
}

const sent = (page: Page, command: string) =>
  page.evaluate((c) => window.__undoSpec?.sent.filter((x) => x === c).length ?? -1, command);

const front = (page: Page) => page.locator(FRONT_TOAST);

/** Drops the files on the grid and waits until they are in. Returns the total before. */
async function dropAll(page: Page): Promise<number> {
  const before = await total(page);
  await page.evaluate((count) => {
    const b64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    const dt = new DataTransfer();
    for (let n = 0; n < count; n++) {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      bytes[bytes.length - 20] = n;
      dt.items.add(new File([bytes], `drop-${n}.png`, { type: "image/png" }));
    }
    const el = document.querySelector(".sq-shell-grid");
    for (const type of ["dragenter", "dragover", "drop"]) {
      el?.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: 600 }),
      );
    }
  }, FILES);
  await expect(page.getByText(`Added ${FILES} items`)).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + FILES);
  expect(await sent(page, "items.add")).toBe(2);
  return before;
}

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-capture--playground");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.evaluate(() => {
    const client = window.__captureMock?.client;
    if (!client) throw new Error("no client");
    const spec = { sent: [] as string[], held: null as Promise<void> | null, release: () => {} };
    window.__undoSpec = spec;
    const call = client.call as (...args: unknown[]) => Promise<unknown>;
    client.call = (async (...args: unknown[]) => {
      spec.sent.push(String(args[0]));
      if (args[0] === "history.undo") await spec.held;
      return call(...args);
    }) as typeof client.call;
  });
});

test("one Undo takes back a drop that took two calls, and Redo and Undo go on with it", async ({
  page,
}) => {
  const before = await dropAll(page);
  await front(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(1);
  await page.keyboard.press("Shift+Meta+z");
  await expect.poll(() => total(page)).toBe(before + FILES);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(3);
});

test("a refused Undo changes nothing and says why, and Command Z tries it again", async ({
  page,
}) => {
  const before = await dropAll(page);
  // One of the first call's items gets a title from elsewhere, so the undo reaches it last.
  const activity = await page.evaluate(async (count) => {
    const client = window.__captureMock?.client;
    const rows = (await client?.call("items.query", { sort: "newest", limit: count }))?.rows;
    const id = rows?.at(-1)?.[0];
    if (!client || !id) throw new Error("no item");
    return (await client.call("items.update", { id, title: "Mine" })).activityId;
  }, FILES);
  await page.keyboard.press("Meta+z");
  await expect(front(page)).toContainText("Could not undo: it was changed again since.");
  await expect(front(page).getByRole("button", { name: "Try Again" })).toBeVisible();
  expect(await total(page)).toBe(before + FILES);

  await page.evaluate(async (id) => {
    if (!id) throw new Error("no activity");
    const target = { kind: "activity" as const, id };
    await window.__captureMock?.client.call("history.undo", { target });
  }, activity);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => total(page)).toBe(before);
});

test("an Undo that takes long says so, and a second Command Z starts nothing behind it", async ({
  page,
}) => {
  const before = await dropAll(page);
  await page.evaluate(() => {
    const spec = window.__undoSpec;
    if (spec)
      spec.held = new Promise((r) => {
        spec.release = r;
      });
  });
  await page.keyboard.press("Meta+z");
  await expect(front(page)).toHaveText(/^Undoing…/);
  await page.keyboard.press("Meta+z");
  await expect(front(page)).toContainText("Try again once this is done.");
  await page.evaluate(() => window.__undoSpec?.release());
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(1);
});

/** Trashes the grid's first item twice, one after another: two toasts, the newer one in front. */
async function trashTwo(page: Page): Promise<number> {
  const before = await total(page);
  for (const gone of [1, 2]) {
    await page.getByRole("option").first().click();
    await page.keyboard.press("Delete");
    await expect.poll(() => total(page)).toBe(before - gone);
  }
  await expect(page.locator(".sq-toast")).toHaveCount(2);
  await expect(front(page)).toHaveCount(1);
  await still(page, ".sq-toast");
  return before;
}

test("a double click on Undo undoes one change, and Command Z goes on at once", async ({
  page,
}) => {
  const before = await trashTwo(page);
  await doubleClick(page, front(page).getByRole("button", { name: "Undo" }));
  // The earlier toast does not answer the undo with "Moved 1 item to Trash".
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(before - 1);
  expect(await sent(page, "history.undo")).toBe(1);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(2);
});

test("a held Command Z undoes one change, a second press the next", async ({ page }) => {
  const before = await trashTwo(page);
  await page.keyboard.down("Meta");
  await hold(page, "z");
  await expect.poll(() => total(page)).toBe(before - 1);
  expect(await sent(page, "history.undo")).toBe(1);
  await page.keyboard.press("z");
  await page.keyboard.up("Meta");
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(2);
});
