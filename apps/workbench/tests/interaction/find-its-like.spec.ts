// A picture dropped on the search, or pasted into it while it is empty, on the mock core: the field
// says so while the drag lasts, the nearest are shown, and nothing is saved unless it is asked for.
// Drags and pastes are the page's own events; what they carry, the story says.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const field = (page: Page) => page.locator(".sq-find-field");
const chip = (page: Page) => page.locator(".sq-search .sq-shell-search-chip-thumb img");
const line = (page: Page) => page.locator(".sq-shell-view-line");
const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const save = (page: Page) => page.getByRole("button", { name: "Save Picture", exact: true });
const toast = (page: Page) => page.locator(".sq-toast");
const label = (page: Page) => page.getByText("Drop to add to your library");

const open = (page: Page, story = "playground") => openStory(page, `app-find-its-like--${story}`);
const total = (page: Page) =>
  page.evaluate(
    async () => (await window.__findLike?.client.call("items.query", { limit: 1 }))?.total ?? -1,
  );
const sent = (page: Page, command: string) =>
  page.evaluate((c) => window.__findLike?.sent.filter((s) => s === c).length ?? -1, command);
const released = (page: Page) => page.evaluate(() => window.__findLike?.released);
const carry = (page: Page, paths: string[], more: object = {}) =>
  page.evaluate(
    ([paths, more]) => {
      if (window.__findLike) window.__findLike.carried = { paths, ...more };
    },
    [paths, more] as const,
  );
const first = (page: Page) =>
  page.evaluate(() => String(window.__squurlShell?.grid?.controller.rows.idAt(0)));

type Where = "page" | "field";
/** One step of a drag from outside, over the page or over the search. */
async function drag(page: Page, step: string, where: Where = "page", types = ["image/png"]) {
  if (where === "field") await expect(field(page)).toBeVisible();
  await page.evaluate(
    ([step, where, types]) => {
      const dataTransfer = new DataTransfer();
      for (const [i, type] of types.entries())
        dataTransfer.items.add(new File(["x"], `${i}.${type.split("/")[1]}`, { type }));
      const r = document
        .querySelector(where === "field" ? ".sq-find-field" : ".sq-shell-grid")
        ?.getBoundingClientRect();
      if (!r) throw new Error(`nothing at the ${where}`);
      const at = { clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height / 2, 300) };
      const on = document.elementFromPoint(at.clientX, at.clientY) ?? document.body;
      on.dispatchEvent(
        new DragEvent(step, { dataTransfer, bubbles: true, cancelable: true, ...at }),
      );
    },
    [step, where, types] as const,
  );
}
async function dropOnSearch(page: Page) {
  await drag(page, "dragenter");
  await drag(page, "dragover");
  await drag(page, "dragover", "field");
  await drag(page, "drop", "field");
}
const paste = (page: Page, o: { text?: string; files?: string[] } = {}) =>
  page.evaluate(({ text, files = ["Kettle.png"] }) => {
    const clipboardData = new DataTransfer();
    for (const name of files) clipboardData.items.add(new File(["x"], name, { type: "image/png" }));
    if (text !== undefined) clipboardData.setData("text/plain", text);
    const e = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    return !document.activeElement?.dispatchEvent(e);
  }, o);

test("the search says what it does with a picture while one is over the window, and says it alone", async ({
  page,
}) => {
  await open(page);
  await expect(field(page)).toHaveCount(0);
  await drag(page, "dragenter");
  await drag(page, "dragover");
  await expect(field(page)).toHaveText("Find what looks like this");
  await expect(field(page)).toHaveAttribute("data-state", "offered");
  await expect(label(page)).toBeVisible();
  const lies = await field(page).boundingBox();
  const search = await page.locator(".sq-shell-search").boundingBox();
  expect(lies?.x).toBeCloseTo(search?.x ?? 0, 0);
  expect(lies?.width).toBeCloseTo(search?.width ?? 0, 0);

  await drag(page, "dragover", "field");
  await expect(field(page)).toHaveAttribute("data-state", "over");
  await expect(label(page)).toHaveCount(0);
  await drag(page, "dragover");
  await expect(field(page)).toHaveAttribute("data-state", "offered");
  await expect(label(page)).toBeVisible();
  await drag(page, "dragleave");
  await expect(field(page)).toHaveCount(0);
  expect(await sent(page, "items.likePicture")).toBe(0);
});

test("dropped there it shows the nearest, saves nothing, and goes with its chip", async ({
  page,
}) => {
  await open(page);
  const before = await total(page);
  await dropOnSearch(page);
  await expect(chip(page)).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(line(page)).toContainText("This picture is not saved.");
  await expect(save(page)).toBeVisible();
  const nearest = await first(page);
  const likes = await sent(page, "items.likePicture");

  // A word beside it asks again, of the same picture.
  await input(page).fill("jar");
  await expect.poll(() => sent(page, "items.likePicture")).toBeGreaterThan(likes);
  await expect(chip(page)).toBeVisible();
  await input(page).fill("");
  await expect.poll(() => first(page)).toBe(nearest);

  expect(await sent(page, "items.add")).toBe(0);
  expect(await total(page)).toBe(before);
  expect(await released(page)).toBe(0);
  await page.locator(".sq-search .sq-shell-search-chip .sq-tag-remove").first().click();
  await expect(chip(page)).toHaveCount(0);
  await expect(save(page)).toHaveCount(0);
  await expect.poll(() => released(page)).toBe(1);
  expect(await total(page)).toBe(before);
});

test("dropped anywhere else it is saved, as ever", async ({ page }) => {
  await open(page);
  const before = await total(page);
  await drag(page, "dragenter");
  await drag(page, "dragover");
  await expect(field(page)).toBeVisible();
  await drag(page, "drop");
  await expect(toast(page)).toContainText("Added 1 item");
  expect(await total(page)).toBe(before + 1);
  expect(await sent(page, "items.likePicture")).toBe(0);
  await expect(chip(page)).toHaveCount(0);
});

test("a picture that is saved comes first and is named, and Save Picture saves another", async ({
  page,
}) => {
  await open(page);
  const saved = await page.evaluate(() => window.__findLike?.saved);
  await carry(page, [saved?.path ?? ""]);
  await dropOnSearch(page);
  await expect(line(page)).toContainText("in the library already. It comes first.");
  await expect(save(page)).toHaveCount(0);
  await expect.poll(() => first(page)).toBe(saved?.id);

  const before = await total(page);
  await carry(page, ["/tmp/given/Kettle.png"]);
  await dropOnSearch(page);
  await expect(line(page)).not.toContainText("already");
  await save(page).click();
  await expect(toast(page)).toContainText("Added 1 item");
  expect(await total(page)).toBe(before + 1);
  await expect(line(page)).toContainText("in the library already. It comes first.");
  await expect(save(page)).toHaveCount(0);
});

test("a film, two pictures and a file that is not there are told why, and nothing is saved", async ({
  page,
}) => {
  await open(page);
  const before = await total(page);
  for (const [paths, more, words] of [
    [["/tmp/given/Reel.mp4"], {}, "“Reel.mp4” has no picture to look for"],
    [["/tmp/given/a.png", "/tmp/given/b.png"], {}, "Look for one picture at a time"],
    [[], { missing: true }, "The picture did not arrive"],
  ] as const) {
    await carry(page, [...paths], more);
    await dropOnSearch(page);
    await expect(toast(page).filter({ hasText: words })).toBeVisible();
    await expect(field(page)).toHaveCount(0);
  }
  await expect(chip(page)).toHaveCount(0);
  expect(await released(page)).toBe(3);
  expect(await total(page)).toBe(before);
});

test("several pictures and a film over the window are only offered to the library", async ({
  page,
}) => {
  await open(page);
  // What a search takes is fetched with the first drag that may be for it.
  await drag(page, "dragenter");
  await drag(page, "dragover");
  await expect(field(page)).toBeVisible();
  await drag(page, "dragleave");
  for (const types of [["image/png", "image/jpeg"], ["video/mp4"]]) {
    await drag(page, "dragenter", "page", types);
    await drag(page, "dragover", "page", types);
    await expect(label(page)).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    await drag(page, "dragleave", "page", types);
  }
});

test("Escape while it is being read stops it, and what comes late is let go of", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const m = window.__findLike;
    if (m) m.hold = new Promise((done) => Object.assign(m, { go: done }));
  });
  await dropOnSearch(page);
  await expect(field(page)).toHaveText("Looking…");
  await expect(page.getByRole("button", { name: "Stop Looking" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await page.evaluate(() => (window.__findLike as unknown as { go(): void }).go());
  await expect.poll(() => released(page)).toBe(1);
  await expect(chip(page)).toHaveCount(0);
});

test("pasted into the empty search it is looked for; beside words it is the field's own", async ({
  page,
}) => {
  await open(page);
  const before = await total(page);
  await input(page).focus();
  // A copied table is words and a picture of them: the words are what was meant.
  expect(await paste(page, { text: "Tea\t4\nJam\t2" })).toBe(false);
  await input(page).fill("jar");
  expect(await paste(page)).toBe(false);
  expect(await sent(page, "items.likePicture")).toBe(0);
  await input(page).fill("");

  expect(await paste(page, { text: "Kettle.png" })).toBe(true);
  await expect(chip(page)).toBeVisible();
  expect(await total(page)).toBe(before);
  expect(await sent(page, "items.add")).toBe(0);
});

test("pasted anywhere else it is saved, as ever", async ({ page }) => {
  await open(page);
  const before = await total(page);
  await page.locator(".sq-shell-grid").focus();
  await paste(page);
  await expect(toast(page)).toContainText("Added 1 item");
  expect(await total(page)).toBe(before + 1);
  expect(await sent(page, "items.likePicture")).toBe(0);
});

test("a search with it is not among the recent ones, and not offered to be kept", async ({
  page,
}) => {
  await open(page);
  await input(page).fill("jar");
  await input(page).press("Enter");
  await page.locator(".sq-search-clear").click();
  await dropOnSearch(page);
  await expect(chip(page)).toBeVisible();
  await input(page).fill("vase");
  await input(page).press("Enter");
  await expect(page.locator(".sq-shell-search-keep")).toHaveCount(0);
  await page.locator(".sq-search-clear").click();
  await expect(chip(page)).toHaveCount(0);
  await input(page).click();
  // In the list, not among the cards: one of the library's is called a vase.
  const recent = page.getByRole("listbox", { name: "Suggestions" }).getByRole("option");
  await expect(recent.filter({ hasText: "jar" })).toBeVisible();
  await expect(recent.filter({ hasText: "vase" })).toHaveCount(0);
});

test("in a narrow window the folded search opens for it, and the sidebar leaves it the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 640 });
  await open(page);
  const rail = page.locator(".sq-shell-rail:visible");
  await expect(rail).toHaveCount(0);
  await drag(page, "dragenter");
  await expect(async () => {
    await drag(page, "dragover");
    await expect(rail).toBeVisible({ timeout: 200 });
  }).toPass();
  await expect(field(page)).toHaveText("Find what looks like this");
  const box = await field(page).boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(248);
  const words = await field(page)
    .locator(".sq-find-words")
    .evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(words, "the words are whole").toBe(true);

  await drag(page, "dragover", "field");
  await expect(rail).toHaveCount(0);
  await expect(async () => {
    await drag(page, "dragover");
    await expect(rail).toBeVisible({ timeout: 200 });
  }).toPass();
  await drag(page, "dragover", "field");
  await drag(page, "drop", "field");
  await expect(line(page)).toContainText("This picture is not saved.");
  await expect(rail).toHaveCount(0);
  await expect(page.locator(".sq-shell-search-button")).toBeVisible();
});

test("a host without it, a board and a page of collections do not offer it", async ({ page }) => {
  await open(page, "without");
  await drag(page, "dragenter");
  await drag(page, "dragover");
  await expect(label(page)).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await open(page);
  await page.getByRole("link", { name: "Collections", exact: true }).first().click();
  await expect(page.locator(".sq-shell-grid")).toHaveCount(0);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "a.png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover"])
      document.body.dispatchEvent(
        new DragEvent(type, { dataTransfer, bubbles: true, clientX: 700, clientY: 400 }),
      );
  });
  await expect(label(page)).toBeVisible();
  await expect(field(page)).toHaveCount(0);
});
