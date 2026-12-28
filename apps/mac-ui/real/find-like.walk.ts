import { copyFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { search } from "./look.ts";
import { added, expect, picture, type Rig, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

/** What of a drag or a paste the page itself sees: a picture, and nothing of where it lies. */
const file = `new File([new Uint8Array(8)], "picture.webp", { type: "image/webp" })`;

/** Carries a picture over the window and lets it go on what `selector` names. */
const drop = (page: Page, selector: string) =>
  page.evaluate(`(async () => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(${file});
    const fire = (el, type, at = {}) => el.dispatchEvent(
      new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }));
    const middle = (el) => {
      const r = el.getBoundingClientRect();
      return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    };
    fire(document.body, "dragenter");
    fire(document.body, "dragover");
    let on = null;
    while (!(on = document.querySelector(${JSON.stringify(selector)})))
      await new Promise((r) => requestAnimationFrame(r));
    fire(document.body, "dragover", middle(on));
    fire(document.body, "drop", middle(on));
  })()`);

const paste = (page: Page) =>
  page.evaluate(`(() => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(${file});
    document.activeElement.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  })()`);

/** The items in the window, in their order. */
const lies = (page: Page) =>
  page.evaluate(() => {
    const rows = window.__squurlShell?.grid?.controller.rows;
    return Array.from({ length: rows?.count ?? 0 }, (_, i) => String(rows?.idAt(i)));
  });

/** Everything that a saved picture leaves behind: its file, a line of Activity, one more item. */
async function left({ core, library }: Rig) {
  const files = readdirSync(library, { recursive: true }).map(String);
  const { activities } = await core.call("history.list", {});
  const { total } = await core.call("items.query", { sort: "newest" });
  return { files: files.filter((f) => !f.includes(".sqlite")).sort(), activities, total };
}

test("a picture on the search finds what looks like it, and is saved only when asked", async ({
  squurl,
}) => {
  const { page, core, shell, folder } = squurl;
  const saved = await added(
    squurl,
    picture("print-23", "Risers, issue 12"),
    picture("prod-01", "Orsund dial"),
    picture("food-02", "Plate"),
    picture("space-08", "Hall"),
  );
  const plate = saved[2] ?? "";
  await expect
    .poll(async () => (await core.call("items.get", { ids: saved })).items.map((i) => i.analysis), {
      timeout: 120_000,
    })
    .toEqual(["done", "done", "done", "done"]);
  await expect.poll(() => lies(page)).toHaveLength(4);
  const before = await left(squurl);
  const chip = page.locator(".sq-shell-search-chip-thumb img");
  const line = page.locator(".sq-shell-view-line");
  const save = ours(page, "button", "savePicture");

  // One that was never saved.
  const stranger = join(folder, "food-01.webp");
  copyFileSync(join(SAMPLES, "food-03.webp"), stranger);
  shell.given.dropped = [stranger];
  await drop(page, ".sq-find-field");
  await expect(chip).toBeVisible();
  await expect(save).toBeVisible();
  await expect.poll(() => lies(page)).toHaveLength(4);
  const found = await lies(page);
  expect(found[0], "the other plate is nearest").toBe(plate);
  expect(await chip.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(20);
  expect(await left(squurl)).toEqual(before);

  // A word beside it narrows them, and without the picture the word is what is left.
  await search(page).fill("dial");
  await expect.poll(() => lies(page)).toEqual([saved[1]]);
  await search(page).fill("");
  await expect.poll(() => lies(page)).toEqual(found);
  await page.locator(".sq-shell-search-chip .sq-tag-remove").click();
  await expect(line).toHaveCount(0);
  await expect.poll(() => lies(page)).toEqual([...saved].reverse());
  expect(await left(squurl)).toEqual(before);

  // One that is in the library, pasted: it is named and comes first. The app's copy of what was on
  // the clipboard goes with the search.
  const copy = join(folder, "Pasted.webp");
  copyFileSync(join(SAMPLES, "food-02.webp"), copy);
  shell.given.pasted = [copy];
  await search(page).focus();
  await paste(page);
  await expect(line).toContainText("in the library already");
  await expect(save).toHaveCount(0);
  expect((await lies(page))[0]).toBe(plate);
  expect(await left(squurl)).toEqual(before);
  expect(shell.released).toEqual([]);

  // Another in its place, and that one is saved after all.
  shell.given.dropped = [stranger];
  await drop(page, ".sq-find-field");
  await expect(save).toBeVisible();
  await expect.poll(() => shell.released).toEqual([copy]);
  await save.click();
  await expect(line).toContainText("in the library already");
  await expect.poll(() => lies(page)).toHaveLength(5);
  const [now] = await lies(page);
  expect(saved).not.toContain(now);
  expect((await left(squurl)).total).toBe(5);

  // Anywhere else a drop saves, as ever.
  await page.locator(".sq-shell-search-chip .sq-tag-remove").click();
  const next = join(folder, "mat-23.webp");
  copyFileSync(join(SAMPLES, "mat-23.webp"), next);
  shell.given.dropped = [next];
  await drop(page, ".sq-shell-grid");
  await expect.poll(() => lies(page)).toHaveLength(6);
});
