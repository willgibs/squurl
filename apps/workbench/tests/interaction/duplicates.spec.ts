import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A dropped file that is already in the library says where it is (capture.duplicates): in the
// Trash, or hidden. (One in the library is covered by shell.spec.ts. Several at once read
// "<n> items already in your library" wherever they are: a fault named in the lane's report.)

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

/** A 2 x 2 PNG; `seed` changes one pixel so the content is its own. */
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
  await dropThenMove(page, "hidden.png", 12, () =>
    page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Hide" }).click(),
  );
  await dropPng(page, "hidden.png", 12);
  await expect(page.getByText("hidden.png is already hidden")).toBeVisible();
});
