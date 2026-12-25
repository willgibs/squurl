import { expect as baseExpect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// A dropped file that is already in the library says where it is (capture.duplicates): in the
// Trash, or hidden; several in one place are counted there. (One in the library is covered by
// shell.spec.ts; every mix of places by dropIn.test.ts.)

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

/** 2 x 2 PNGs in one drop; each `seed` changes one pixel so the content is its own. */
async function dropPngs(page: Page, files: [name: string, seed: number][]): Promise<void> {
  await page.evaluate((list) => {
    const b64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    const dt = new DataTransfer();
    for (const [n, s] of list) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      bytes[bytes.length - 20] = s;
      dt.items.add(new File([bytes], n, { type: "image/png" }));
    }
    const target = document.querySelector(".sq-grid") ?? document.body;
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
    }
  }, files);
}

const dropPng = (page: Page, name: string, seed: number) => dropPngs(page, [[name, seed]]);

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-shell--playground");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

/** Drops a new file, then moves that save with `away` (it leaves the grid). */
async function dropThenMove(page: Page, name: string, seed: number, away: () => Promise<void>) {
  const before = await total(page);
  await dropPng(page, name, seed);
  await expect(page.getByText("Added 1 item")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
  await page
    .getByRole("option", { name: new RegExp(name.replace(".", "\\.")) })
    .first()
    .click();
  await away();
  await expect.poll(() => total(page)).toBe(before);
}

test("a file already in the Trash says so", async ({ page }) => {
  await dropThenMove(page, "trashed.png", 11, () => page.keyboard.press("Delete"));
  await dropPng(page, "trashed.png", 11);
  await expect(page.getByText("trashed.png is already in the Trash")).toBeVisible();
});

test("a file that is hidden says so", async ({ page }) => {
  await dropThenMove(page, "hidden.png", 12, async () => {
    await page.getByRole("option", { selected: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Hide" }).click();
  });
  await dropPng(page, "hidden.png", 12);
  await expect(page.getByText("hidden.png is already hidden")).toBeVisible();
});

test("two files already in the Trash are counted there", async ({ page }) => {
  const pair: [string, number][] = [
    ["first.png", 13],
    ["second.png", 14],
  ];
  const before = await total(page);
  await dropPngs(page, pair);
  await expect(page.getByText("Added 2 items")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 2);
  const card = (name: string) =>
    page.getByRole("option", { name: new RegExp(name.replace(".", "\\.")) }).first();
  await card("first.png").click();
  await card("second.png").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Delete");
  await expect.poll(() => total(page)).toBe(before);
  await dropPngs(page, pair);
  await expect(page.getByText("2 items already in the Trash")).toBeVisible();
  await expect(page.getByText(/already in your library/)).toHaveCount(0);
});

test("a mix of places is one sentence of numbers", async ({ page }) => {
  await dropThenMove(page, "binned.png", 15, () => page.keyboard.press("Delete"));
  const before = await total(page);
  await dropPng(page, "kept.png", 16);
  await expect.poll(() => total(page)).toBe(before + 1);
  await dropPngs(page, [
    ["kept.png", 16],
    ["binned.png", 15],
  ]);
  const toast = page.locator(FRONT_TOAST);
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText("Already in Squurl: 1 in your library, 1 in the Trash");
  await expect(page.getByText(/is already/)).toHaveCount(0);
});

test("a drop that adds one and meets one is one toast, and its Undo undoes the add", async ({
  page,
}) => {
  // The name carries U+202E: the toast's words pass the one rule, so the sentence stays in order.
  const odd = `Harbor${String.fromCharCode(0x202e)}poster.png`;
  const before = await total(page);
  await dropPng(page, odd, 17);
  await expect.poll(() => total(page)).toBe(before + 1);
  await dropPngs(page, [
    ["fresh.png", 18],
    [odd, 17],
  ]);
  const toast = page.locator(FRONT_TOAST);
  await expect(toast).toHaveCount(1);
  await expect(toast.locator(".sq-toast-title")).toHaveText("Added 1 item.");
  await expect(toast.locator(".sq-toast-description")).toHaveText(
    "Harborposter.png is already in your library.",
  );
  await expect.poll(() => total(page)).toBe(before + 2);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => total(page)).toBe(before + 1);
});
