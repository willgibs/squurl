// A collection saved as one file, given to the window, which opens none: one question says so,
// whichever way it came, and nothing of it is kept. Drops are the page's own events with built
// DataTransfer objects: nothing reaches the system.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

/** The question; a toast is a dialog too. */
const question = (page: Page) => page.locator(".sq-dialog");
const total = (page: Page) =>
  page.evaluate(
    async () => (await window.__captureMock?.client.call("items.query", { limit: 1 }))?.total,
  );

/** Drops files by these names on what `on` finds; a name that ends in .png holds a picture. */
const drop = (page: Page, on: string, names: string[]) =>
  page.evaluate(
    ([on, names]) => {
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
      const dataTransfer = new DataTransfer();
      for (const name of names) {
        const bytes = name.endsWith(".png")
          ? Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
          : new Uint8Array([1, 2, 3]);
        dataTransfer.items.add(new File([bytes], name));
      }
      const el = document.querySelector(on);
      if (!el) throw new Error(`nothing at ${on}`);
      const r = el.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      for (const type of ["dragenter", "dragover", "drop"])
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }),
        );
    },
    [on, names] as const,
  );

test("dropped on the library or on a collection, it is named once and nothing is added", async ({
  page,
}) => {
  await openStory(page, "app-capture--playground");
  const before = await total(page);
  for (const on of [".sq-shell-grid", '.sq-shell-rail [data-drop^="collection:"]']) {
    await drop(page, on, ["Smart ring.squurl"]);
    await expect(question(page)).toHaveAccessibleName("“Smart ring” was not opened");
    await expect(question(page)).toHaveAccessibleDescription(
      "Squurl’s window cannot open a collection saved as a file. Nothing was added to your library.",
    );
    await expect(page.locator(".sq-toast")).toHaveCount(0);
    // A browser has no updates of its own to look for.
    await expect(question(page).getByRole("button")).toHaveText(["OK"]);
    await page.keyboard.press("Escape");
    await expect(question(page)).toHaveCount(0);
  }
  expect(await total(page)).toBe(before);
});

test("the pictures that came with it are added, and the question does not deny it", async ({
  page,
}) => {
  await openStory(page, "app-capture--playground");
  const before = (await total(page)) ?? 0;
  await drop(page, ".sq-shell-grid", ["a.squurl", "photo.png", "b.squurl"]);
  await expect(question(page)).toHaveAccessibleName("2 collections were not opened");
  await expect(question(page)).toHaveAccessibleDescription(
    "Squurl’s window cannot open collections saved as files.",
  );
  await question(page).getByRole("button", { name: "OK" }).click();
  await expect(page.locator(".sq-toast").getByText(/^Added 1 item/)).toBeVisible();
  expect(await total(page)).toBe(before + 1);
});

test("dropped on a board, it leaves nothing there", async ({ page }) => {
  await openStory(page, "app-boards--open-mac");
  const things = page.locator(".sq-board-page .sq-node");
  await expect(things.first()).toBeVisible();
  const before = await things.count();
  await page.evaluate(() => {
    const path = "/tmp/scratch/Smart ring.zip";
    if (window.__boards) window.__boards.carried = { paths: [path], collections: [path] };
  });
  await drop(page, ".sq-board-page [role=listbox]", ["Smart ring.zip"]);
  await expect(question(page)).toHaveAccessibleName("“Smart ring” was not opened");
  await question(page).getByRole("button", { name: "OK" }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(things).toHaveCount(before);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("opened with the app, it offers to look for a newer Squurl and shows what was found", async ({
  page,
}) => {
  await openStory(page, "app-capture--opened-collection");
  await expect(question(page)).toHaveAccessibleName("“Smart ring” was not opened");
  await question(page).getByRole("button", { name: "Check for Updates" }).click();
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible();
  expect(await page.evaluate(() => window.__hostMock?.calls.map(([c]) => c))).toContain(
    "checkForUpdates",
  );
});
