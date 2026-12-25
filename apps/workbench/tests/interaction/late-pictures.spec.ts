// A real core answers that a file is saved and makes its picture after that, some milliseconds or
// some minutes later. The mock has it at once, unless it is asked to be late, as here: what stands in
// the picture's place meanwhile, and that the picture takes it wherever the save shows by then. All
// suites can be run that way: WORKBENCH_LATE_PICTURES in playwright.config.ts.
import { expect, type Page, test } from "@playwright/test";
import type { LatePictures } from "@squurl/core-mock";
import { openStory } from "../helpers/story.ts";

const LATE = 1500;

async function open(page: Page, story: string, late: LatePictures): Promise<void> {
  await page.addInitScript((late) => {
    window.__latePictures = late;
  }, late);
  await openStory(page, story);
}

/** Files let go over something: the story's host says which they are (`given`). */
const drop = (page: Page, on: string) =>
  page
    .locator(on)
    .first()
    .evaluate((el) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["x"], "Catalog.pdf"));
      const r = el.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      for (const type of ["dragenter", "dragover", "drop"])
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }),
        );
    });

const catalog = (page: Page) => page.getByRole("option", { name: /^Catalog/ });
/** A picture that is drawn: loaded, and with pixels. */
const drawn = (page: Page, within: string) =>
  page
    .locator(within)
    .first()
    .evaluate((el) =>
      [...el.querySelectorAll("img")].some(
        (img) =>
          img.complete && img.naturalWidth > 0 && img.checkVisibility({ opacityProperty: true }),
      ),
    );
const ratio = async (page: Page) => {
  const box = await catalog(page).boundingBox();
  return box ? box.width / box.height : 0;
};

for (const failsFirst of [false, true])
  test(`a card says its words until its picture is made${failsFirst ? ", also after a first try that failed" : ""}, and then has its shape`, async ({
    page,
  }) => {
    await open(page, "app-capture--given-by-path", { after: LATE, failsFirst });
    await drop(page, ".sq-shell-grid");
    await expect(catalog(page)).toBeVisible();
    await expect(catalog(page)).toHaveAttribute("data-words", "");
    await expect(catalog(page)).toContainText("PDF");
    await expect.poll(() => drawn(page, "[role=option][aria-label^=Catalog]")).toBe(true);
    await expect(catalog(page)).not.toHaveAttribute("data-words", "");
    await expect.poll(() => ratio(page)).toBeCloseTo(612 / 792, 1);
  });

test("a save opened before its picture is made has it as it comes, and stays open", async ({
  page,
}) => {
  await open(page, "app-capture--given-by-path", { after: LATE });
  await drop(page, ".sq-shell-grid");
  await catalog(page).dblclick();
  const stage = page.locator(".sq-focus-stage");
  await expect(stage).toBeVisible();
  const picture = page.locator(".sq-morph-image");
  const shape = async () => {
    const drawn = await picture.evaluate((img: HTMLImageElement) => img.naturalWidth > 0);
    const box = await picture.boundingBox();
    return drawn && box ? Math.round((box.width / box.height) * 100) : 0;
  };
  await expect.poll(shape).toBe(Math.round((612 / 792) * 100));
  await expect(stage).toBeVisible();
});

test("a collection's shelf has the picture of what was dropped on it once that is made", async ({
  page,
}) => {
  await open(page, "app-capture--given-by-path", { after: LATE });
  await drop(page, ".sq-shell-rail .sq-rail-row:has-text('Interiors')");
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  const shelf = page.locator(".sq-collection", { hasText: "Interiors" });
  await expect(shelf).toBeVisible();
  await expect
    .poll(() =>
      shelf.evaluate((el) =>
        [...el.querySelectorAll("img")].some((img) => img.complete && img.naturalWidth > 0),
      ),
    )
    .toBe(true);
});
