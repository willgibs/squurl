import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// See Everything: every thing of the view in the window at once, by color, by likeness or by time, and
// back to the grid as it was left. The canvas says nothing to a test, so these go by what a person is told: the list, the
// thing that is pointed at, and the grid that is there afterwards.

const button = (page: Page) => page.getByRole("button", { name: "See Everything" });
const wall = (page: Page) => page.getByRole("listbox", { name: "Everything, by color" });
const thing = (page: Page, on = wall(page)) => on.getByRole("option");
const at = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector<HTMLElement>(".sq-shell-grid-area");
    return area?.dataset.wall ?? "grid";
  });
const reads = (page: Page, what: string) => expect.poll(() => at(page)).toBe(what);
const grid = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) throw new Error("no grid");
    return {
      first: String(ctl.rows.idAt(0)),
      count: ctl.rows.count,
      top: ctl.scrollTop,
      columns: ctl.layout.cols,
      focused: ctl.focusIdx < 0 ? null : String(ctl.rows.idAt(ctl.focusIdx)),
    };
  });
const answer = (page: Page, sort: "newest" | "oldest" | "by_color" | "by_likeness") =>
  page.evaluate(async (sort) => {
    const r = await window.__everything?.client.call("items.query", { sort });
    return (r?.rows ?? []).map(([id]) => String(id));
  }, sort);
/** What was asked of the core since the story opened. */
const asked = (page: Page, command: string) =>
  page.evaluate((c) => window.__everything?.asked.filter((a) => a === c).length ?? 0, command);
const kept = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["library.order"] ?? null);

async function open(page: Page): Promise<void> {
  await button(page).click();
  await reads(page, "everything");
}

test("the button shows all of it, and Escape is back at the same place", async ({ page }) => {
  await openStory(page, "app-everything--museum");
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollBy(900));
  const before = await grid(page);
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  await open(page);
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  await expect(wall(page)).toBeFocused();
  // The grid is out of sight and out of reach.
  await expect(page.getByRole("listbox", { name: "Library" })).toHaveCount(0);
  await page.keyboard.press("Home");
  await expect(thing(page)).toHaveAttribute("aria-posinset", "1");
  await expect(thing(page)).toHaveAttribute("aria-setsize", String(before.count));
  await page.keyboard.press("Escape");
  await reads(page, "grid");
  const after = await grid(page);
  expect(after).toMatchObject({ first: before.first, top: before.top, count: before.count });
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  // Most who go in come out again: it is still there, and nothing is read a second time.
  await open(page);
  const pictures = () =>
    page.evaluate(() =>
      Number(document.querySelector<HTMLElement>(".sq-wall canvas")?.dataset.pictures),
    );
  // The note and the link too: they say what they are.
  await expect.poll(pictures, { timeout: 20_000 }).toBe(before.count);
  await page.keyboard.press("Escape");
  await reads(page, "grid");
  const read = [await asked(page, "items.query"), await asked(page, "items.get")];
  await open(page);
  expect([await asked(page, "items.query"), await asked(page, "items.get")]).toEqual(read);
});

test("arrows go from picture to picture by name, and Return goes in by color for this visit", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  await page.keyboard.press("Home");
  const names = new Set<string>();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowDown"]) {
    await page.keyboard.press(key);
    await expect(thing(page)).not.toHaveAccessibleName(/^Item \d/);
    names.add((await thing(page).getAttribute("aria-label")) ?? "");
  }
  expect(names.size).toBe(4);
  const chosen = await thing(page).getAttribute("aria-label");
  await page.keyboard.press("Enter");
  await reads(page, "grid");
  const inside = await grid(page);
  expect(inside.first).toBe((await answer(page, "by_color"))[0]);
  await expect(page.locator(".sq-grid-card:focus")).toHaveAccessibleName(chosen ?? "");
  // It is a visit: the order that is kept is the one from before, and All is that again.
  expect(await kept(page)).toBeNull();
  await page.getByRole("link", { name: "All", exact: true }).click();
  const newest = await answer(page, "newest");
  await expect.poll(async () => (await grid(page)).first).toBe(newest[0]);
});

test("the switch turns it to another order, a press goes in in that one, and it is there again the next time", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  const order = page.getByRole("group", { name: "Order" });
  const listed = (by: string) => page.getByRole("listbox", { name: `Everything, by ${by}` });
  await order.getByRole("button", { name: "Time" }).click();
  await expect(listed("time")).toBeFocused();
  // The years, or the months of one, stand over the columns.
  await expect(page.locator(".sq-wall-time").first()).toBeVisible();
  // Turned again before they are all there, while something is saved.
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll<HTMLElement>(".sq-wall-orders button")];
    buttons.find((b) => b.textContent === "Likeness")?.click();
    void window.__everything?.client.call("items.add", {
      inputs: [{ kind: "note", text: "Saved while they were in the air." }],
    });
  });
  await expect(page.locator(".sq-wall-time")).toHaveCount(0);
  const alike = listed("likeness");
  await expect
    .poll(async () => {
      // No key points at anything while they are in the air.
      await alike.press("Home");
      const on = thing(page, alike);
      return (await on.count()) ? on.getAttribute("aria-setsize") : null;
    })
    .toBe(String((await answer(page, "newest")).length));
  await alike.press("ArrowRight");
  await expect(thing(page, alike)).not.toHaveAccessibleName(/^Item \d/);
  const chosen = await thing(page, alike).getAttribute("aria-label");
  await page.keyboard.press("Enter");
  await reads(page, "grid");
  expect((await grid(page)).first).toBe((await answer(page, "by_likeness"))[0]);
  await expect(page.locator(".sq-grid-card:focus")).toHaveAccessibleName(chosen ?? "");
  // The grid's own order is what it was; that of everything is the one that was chosen.
  expect(await kept(page)).toBeNull();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await open(page);
  await expect(order.getByRole("button", { name: "Likeness" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(alike).toBeFocused();
});

test("a press on a picture goes to that picture", async ({ page }) => {
  await openStory(page, "app-everything--by-color");
  await open(page);
  const box = await wall(page).boundingBox();
  if (!box) throw new Error("no wall");
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.6);
  await expect(thing(page)).not.toHaveAccessibleName(/^Item \d/);
  const chosen = await thing(page).getAttribute("aria-label");
  await page.mouse.down();
  await page.mouse.up();
  await reads(page, "grid");
  const card = page.locator(".sq-grid-card:focus");
  await expect(card).toHaveAccessibleName(chosen ?? "");
  await expect(card).toBeInViewport();
});

test("a pinch goes through the sizes to everything and in again, and a little one goes back", async ({
  page,
}) => {
  await openStory(page, "app-everything--by-color");
  await page.mouse.move(800, 450);
  const pinch = async (by: number[]) => {
    await page.keyboard.down("Control");
    for (const d of by) await page.mouse.wheel(0, d);
    await page.keyboard.up("Control");
  };
  // Fingers apart: from Small to Medium.
  const small = (await grid(page)).columns;
  await pinch([-15, -15]);
  await expect.poll(async () => (await grid(page)).columns).toBeLessThan(small);
  await page.waitForTimeout(250);
  // Together again, and only a little further.
  await pinch([15, 15]);
  await expect.poll(async () => (await grid(page)).columns).toBe(small);
  await page.waitForTimeout(250);
  await pinch([6]);
  await reads(page, "grid");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  await pinch([40, 40, 40]);
  await reads(page, "everything");
  await pinch([-40, -40, -40]);
  await reads(page, "grid");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
});

test("one notch of a mouse's wheel with Control is enough, there and back", async ({ page }) => {
  await openStory(page, "app-everything--by-color");
  await page.mouse.move(800, 450);
  const notch = async (by: number) => {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, by);
    await page.keyboard.up("Control");
  };
  await notch(100);
  await reads(page, "everything");
  await page.waitForTimeout(250);
  await notch(-100);
  await reads(page, "grid");
});

test("Command with minus and plus are the same steps", async ({ page }) => {
  await openStory(page, "app-everything--museum");
  await page.keyboard.press("Meta+Equal");
  const medium = (await grid(page)).columns;
  await page.keyboard.press("Meta+Minus");
  await expect.poll(async () => (await grid(page)).columns).toBeGreaterThan(medium);
  await page.keyboard.press("Meta+Minus");
  await reads(page, "everything");
  await page.keyboard.press("Meta+Equal");
  await reads(page, "grid");
  // And 0 is all of it from any size, and back.
  await page.keyboard.press("Meta+Equal");
  await page.keyboard.press("Meta+0");
  await reads(page, "everything");
  await page.keyboard.press("Meta+0");
  await reads(page, "grid");
});

test("the button stands for the view: not where all is in sight, and a search leaves it", async ({
  page,
}) => {
  await openStory(page, "app-everything--few");
  await expect(page.locator(".sq-grid-card")).toHaveCount(4);
  await expect(button(page)).toHaveCount(0);

  await openStory(page, "app-everything--museum");
  await expect(button(page)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the library" }).fill("vase");
  await expect.poll(async () => (await grid(page)).count).toBeLessThan(20);
  await expect(button(page)).toBeVisible();
});

test("a search lights what it finds: the arrows go among that, and Return goes in to it", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  const all = (await grid(page)).count;
  const field = page.getByRole("searchbox", { name: "Search the library" });
  await field.fill("vase");
  await expect.poll(async () => (await grid(page)).count).toBeLessThan(20);
  // It stays open at every letter, and what is typed goes on into the field.
  expect(await at(page)).toBe("everything");
  await expect(field).toBeFocused();
  const found = (await grid(page)).count;
  expect(found).toBeGreaterThan(1);
  expect(found).toBeLessThan(all);
  await wall(page).focus();
  await page.keyboard.press("Home");
  await expect(thing(page)).toHaveAttribute("aria-setsize", String(found));
  await expect(thing(page)).not.toHaveAccessibleName(/^Item \d/);
  const first = await thing(page).getAttribute("aria-label");
  await page.keyboard.press("End");
  await expect(thing(page)).toHaveAttribute("aria-posinset", String(found));
  await page.keyboard.press("Home");
  await expect(thing(page)).toHaveAccessibleName(first ?? "");
  await page.keyboard.press("Enter");
  await reads(page, "grid");
  expect((await grid(page)).count).toBe(found);
  await expect(page.locator(".sq-grid-card:focus")).toHaveAccessibleName(first ?? "");
  // Out again with the search still there, then without it: all of it is lit again.
  await open(page);
  await field.fill("");
  await wall(page).focus();
  await page.keyboard.press("Home");
  await expect(thing(page)).toHaveAttribute("aria-setsize", String(all));
  await field.fill("zzzz nothing");
  await expect(page.getByText("No results for")).toBeVisible();
  expect(await at(page)).toBe("everything");
});

test("Keep as Picture is a command too, while everything stands there", async ({ page }) => {
  await openStory(page, "app-everything--museum");
  const panel = page.getByRole("dialog", { name: "Keep as Picture" });
  const find = async () => {
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Command Palette" });
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.type("keep as picture");
    return palette.getByRole("option", { name: "Keep as Picture", exact: true });
  };
  await expect(await find()).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await open(page);
  const command = await find();
  await expect(command).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  // Under its button, as when that is pressed.
  const under = await page.getByRole("button", { name: "Keep as Picture" }).boundingBox();
  const at_ = await panel.boundingBox();
  expect(at_?.y ?? 0).toBeGreaterThan((under?.y ?? 0) + (under?.height ?? 0) - 1);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Keep as Picture" }).click();
  await expect(panel).toBeVisible();
  // It goes with what it is of.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("Escape");
  await reads(page, "grid");
});

test("nothing hidden or in the Trash is there, and what is hidden meanwhile goes", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  await page.keyboard.press("End");
  const size = async () => Number(await thing(page).getAttribute("aria-setsize"));
  const before = await size();
  const [gone] = await answer(page, "by_color");
  await page.evaluate(
    (id) => window.__everything?.client.call("items.hide", { ids: [id as never] } as never),
    gone,
  );
  await expect.poll(size).toBe(before - 1);
  await page.keyboard.press("Escape");
  await reads(page, "grid");
  await page.getByRole("link", { name: "Hidden", exact: true }).click();
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  await expect(button(page)).toHaveCount(0);
  // Out of sight on purpose: there is no way to it here, by no key and no pinch.
  await page.keyboard.press("Meta+0");
  await page.keyboard.press("Meta+Minus");
  await page.mouse.move(800, 450);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 50);
  await page.mouse.wheel(0, 50);
  await page.keyboard.up("Control");
  await page.waitForTimeout(400);
  expect(await at(page)).toBe("grid");
});

test("what is hidden or deleted meanwhile leaves its picture to nobody", async ({ page }) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  // The last one is pointed at, which stays: it says how many there are.
  await page.keyboard.press("End");
  const size = async () => Number(await thing(page).getAttribute("aria-setsize"));
  /** So many places in the drawing's memory hold a picture. */
  const pictures = () =>
    page.evaluate(() =>
      Number(document.querySelector<HTMLElement>(".sq-wall canvas")?.dataset.pictures),
    );
  const drawn = await size();
  await expect.poll(pictures, { timeout: 20_000 }).toBe(drawn);
  const ids = await page.evaluate(async () => {
    const it = window.__everything;
    const rows = (await it?.client.call("items.query", { sort: "by_color" }))?.rows ?? [];
    const all = rows.map(([id]) => id);
    const items = (await it?.client.call("items.get", { ids: all.slice(0, 40) }))?.items ?? [];
    return items.filter((item) => item.kind === "image").map((item) => item.id);
  });
  const ways = {
    "hidden by the person": (id: string) =>
      page.evaluate(
        (id) => window.__everything?.client.call("items.hide", { ids: [id as never] }),
        id,
      ),
    "hidden by an agent": (id: string) =>
      page.evaluate(async (id) => {
        const it = window.__everything;
        await it?.client.call("clients.setAccess", { agentAccess: true });
        await it?.agent.call("items.hide", { ids: [id as never] });
      }, id),
    "deleted for good": (id: string) =>
      page.evaluate(async (id) => {
        const client = window.__everything?.client;
        await client?.call("items.trash", { ids: [id as never] });
        await client?.call("items.deleteForever", { ids: [id as never] });
      }, id),
  };
  let gone = 0;
  for (const [how, go] of Object.entries(ways)) {
    await go(ids[gone] as string);
    gone++;
    await expect.poll(size, how).toBe(drawn - 1);
    // At that moment, and not only once its place is taken.
    expect(await pictures(), how).toBe(drawn - 1);
    await page.evaluate(
      (text) => window.__everything?.client.call("items.add", { inputs: [{ kind: "note", text }] }),
      `Saved after one was ${how}`,
    );
    await expect.poll(size, how).toBe(drawn);
    // The note that came has words of its own there.
    await expect.poll(pictures, how).toBe(drawn);
  }
});

test("what is selected in the grid is left alone while it is out of sight", async ({ page }) => {
  await openStory(page, "app-everything--museum");
  await page.locator(".sq-grid-card").first().focus();
  await page.keyboard.press("Meta+a");
  // Without a selection it stays in the page, inert and out of sight.
  const selected = page.locator(".sq-shell-selection[data-open]");
  await expect(selected).toBeVisible();
  const { count } = await grid(page);
  await open(page);
  await expect(selected).toHaveCount(0);
  // Nor does a browser act in its place: on Backspace some leave the page.
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Meta+a");
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
  expect(await at(page)).toBe("everything");
  await page.keyboard.press("Escape");
  await reads(page, "grid");
  await expect(selected).toBeVisible();
  expect((await grid(page)).count).toBe(count);
});

test("Keep as Picture draws all of it and saves it under its name and the day", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  const keep = page.getByRole("button", { name: "Keep as Picture" });
  await expect(keep).toHaveCount(0);
  await open(page);
  await keep.click();
  const picture = page.getByRole("img", { name: "Everything, by color" });
  await expect(picture).toBeVisible({ timeout: 20_000 });
  const size = await picture.evaluate((img: HTMLImageElement) => [
    img.naturalWidth,
    img.naturalHeight,
  ]);
  expect(size[0]).toBe(4096);
  const says = page.getByText(`JPEG, 4,096 × ${size[1]?.toLocaleString("en-US")}`);
  await expect(says).toBeVisible();
  // On one line, with room left for "Copied" in place of "Copy".
  const room = await says.evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    return {
      lines: words.getClientRects().length,
      left: el.clientWidth - words.getBoundingClientRect().width,
    };
  });
  expect(room.lines).toBe(1);
  expect(room.left).toBeGreaterThan(16);
  // A margin on all four sides, as wide as the gaps, and nothing in it that has no picture: the note
  // and the link stand in the window in a color of their own.
  const seen = await picture.evaluate(async (img: HTMLImageElement) => {
    const at = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext("2d");
    if (!at) throw new Error("no canvas");
    at.drawImage(img, 0, 0);
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const { data } = at.getImageData(0, 0, w, h);
    const probe = document.createElement("i");
    probe.style.cssText = "color: var(--sq-fill-control); background: var(--sq-ground)";
    document.querySelector(".sq-shell-grid-area")?.append(probe);
    const { color, backgroundColor } = getComputedStyle(probe);
    probe.remove();
    const over = new OffscreenCanvas(2, 1).getContext("2d");
    if (!over) throw new Error("no canvas");
    over.fillStyle = backgroundColor;
    over.fillRect(0, 0, 2, 1);
    over.fillStyle = color;
    over.fillRect(1, 0, 1, 1);
    const [ground, words] = [
      over.getImageData(0, 0, 1, 1).data,
      over.getImageData(1, 0, 1, 1).data,
    ];
    const is = (x: number, y: number, c: Uint8ClampedArray, by: number) =>
      [0, 1, 2].every(
        (k) => Math.abs((data[(y * w + x) * 4 + k] as number) - (c[k] as number)) <= by,
      );
    const along = (n: number, of: (i: number) => boolean) =>
      Array.from({ length: Math.floor(n / 4) }, (_, i) => i * 4).every(of);
    // JPEG lets a picture's edge shine a little into the rest of its square of eight pixels: the margin
    // ends where something stands, not where that begins.
    const margin = (n: number, line: (d: number) => boolean) => {
      let d = 0;
      while (d < n && line(d)) d++;
      return d;
    };
    let inWords = 0;
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) if (is(x, y, words, 1)) inWords++;
    return {
      margins: [
        margin(w, (d) => along(h, (y) => is(d, y, ground, 64))),
        margin(h, (d) => along(w, (x) => is(x, d, ground, 64))),
        margin(w, (d) => along(h, (y) => is(w - 1 - d, y, ground, 64))),
        margin(h, (d) => along(w, (x) => is(x, h - 1 - d, ground, 64))),
      ],
      words: inWords / ((w * h) / 64),
    };
  });
  expect(Math.min(...seen.margins)).toBeGreaterThan(8);
  expect(Math.max(...seen.margins) - Math.min(...seen.margins)).toBeLessThanOrEqual(2);
  expect(seen.words).toBeLessThan(0.002);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save…" }).click();
  expect((await download).suggestedFilename()).toMatch(/^Everything, \d+ \w+ \d{4}\.jpg$/);
  await expect(picture).toHaveCount(0);
  expect(await at(page)).toBe("everything");
  // What stands there has the keys again: the next Escape is meant for it, not for a hint.
  await expect(wall(page)).toBeFocused();
  await keep.click();
  await expect(picture).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(picture).toHaveCount(0);
  await expect(wall(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await reads(page, "grid");
});

test("a word far wider than high stands whole on its tile, in the window and in the picture", async ({
  page,
}) => {
  await openStory(page, "app-everything--marks");
  await open(page);
  // Both its ends are there, one red and one blue, of each of the three.
  const ends = (src: string) =>
    page.evaluate(async (from) => {
      const picture = await createImageBitmap(await (await fetch(from)).blob());
      const [w, h] = [picture.width, picture.height];
      const at = new OffscreenCanvas(w, h).getContext("2d");
      if (!at) throw new Error("no canvas");
      at.drawImage(picture, 0, 0);
      const { data } = at.getImageData(0, 0, w, h);
      const near = (i: number, [r, g, b]: [number, number, number]) =>
        Math.hypot(
          (data[i] as number) - r,
          (data[i + 1] as number) - g,
          (data[i + 2] as number) - b,
        ) < 40;
      let [red, blue] = [0, 0];
      for (let i = 0; i < data.length; i += 4) {
        if (near(i, [0xe0, 0x18, 0x1e])) red++;
        if (near(i, [0x12, 0x46, 0xe0])) blue++;
      }
      return { red: (red / (w * h)) * 1e4, blue: (blue / (w * h)) * 1e4 };
    }, src);
  await expect
    .poll(() => page.locator(".sq-wall canvas").getAttribute("data-pictures").then(Number))
    .toBeGreaterThanOrEqual(17);
  // One that is counted is still coming in over its color.
  await expect
    .poll(async () => {
      const shot = await page.locator(".sq-wall canvas").screenshot();
      const { red, blue } = await ends(`data:image/png;base64,${shot.toString("base64")}`);
      return Math.min(red, blue);
    })
    .toBeGreaterThan(5);
  await page.getByRole("button", { name: "Keep as Picture" }).click();
  const picture = page.getByRole("img", { name: "Everything, by color" });
  await expect(picture).toBeVisible({ timeout: 20_000 });
  const kept = await ends((await picture.getAttribute("src")) ?? "");
  expect(Math.min(kept.red, kept.blue)).toBeGreaterThan(5);
});

test("of nothing but notes there is no picture to keep", async ({ page }) => {
  await openStory(page, "app-everything--notes");
  await page.keyboard.press("ControlOrMeta+0");
  await expect.poll(() => at(page)).toBe("everything");
  await expect(page.getByRole("button", { name: "See Everything" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep as Picture" })).toHaveCount(0);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "See Everything" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Keep as Picture" })).toHaveCount(0);
});

test("what stands there follows when the Mac changes between Light and Dark", async ({ page }) => {
  await openStory(page, "app-everything--notes");
  await page.keyboard.press("ControlOrMeta+0");
  await reads(page, "everything");
  /** How much of the wall is light, of a hundred. */
  const light = async () => {
    const shot = (await page.locator(".sq-wall canvas").screenshot()).toString("base64");
    return page.evaluate(async (png) => {
      const from = await fetch(`data:image/png;base64,${png}`);
      const picture = await createImageBitmap(await from.blob());
      const at = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      if (!at) throw new Error("no canvas");
      at.drawImage(picture, 0, 0);
      const { data } = at.getImageData(0, 0, picture.width, picture.height);
      let n = 0;
      for (let i = 1; i < data.length; i += 4) if ((data[i] as number) > 128) n++;
      return Math.round((n / (data.length / 4)) * 100);
    }, shot);
  };
  const scheme = (to: string) =>
    page.evaluate((s) => {
      document.documentElement.dataset.scheme = s;
    }, to);
  // The tiles of notes and links keep their colors, as pictures do: the ground is what follows.
  await expect.poll(light).toBeGreaterThan(55);
  await scheme("dark");
  await expect.poll(light).toBeLessThan(45);
  await scheme("light");
  await expect.poll(light).toBeGreaterThan(55);
});

test("the picture has what is seen: a search's own lit, nothing hidden, and none without its panel", async ({
  page,
}) => {
  await openStory(page, "app-everything--museum");
  await open(page);
  const keep = page.getByRole("button", { name: "Keep as Picture" });
  const picture = page.getByRole("img", { name: "Everything, by color" });
  // How far the picture is from the ground, all over it, and which picture it is.
  const strength = () =>
    picture.evaluate(async (img: HTMLImageElement) => {
      const at = new OffscreenCanvas(128, 88).getContext("2d");
      if (!at) throw new Error("no canvas");
      at.drawImage(img, 0, 0, 128, 88);
      const { data } = at.getImageData(0, 0, 128, 88);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4)
        sum += Math.max(...data.slice(i, i + 3)) - Math.min(...data.slice(i, i + 3));
      return { src: img.src, colors: sum / (128 * 88) };
    });
  await keep.click();
  await expect(picture).toBeVisible({ timeout: 20_000 });
  const all = await strength();
  // One is hidden while the panel is open: this picture goes, and one without it is made.
  const [gone] = await answer(page, "by_color");
  await page.evaluate(
    (id) => window.__everything?.client.call("items.hide", { ids: [id as never] } as never),
    gone,
  );
  await expect
    .poll(async () => ((await picture.count()) ? (await strength()).src : all.src), {
      timeout: 20_000,
    })
    .not.toBe(all.src);
  await page.keyboard.press("Escape");
  await expect(picture).toHaveCount(0);
  expect(await at(page)).toBe("everything");
  // With a search most of it has fallen back, here as in the window.
  await page.getByRole("searchbox", { name: "Search the library" }).fill("vase");
  await expect.poll(async () => (await grid(page)).count).toBeLessThan(20);
  await keep.click();
  await expect(picture).toBeVisible({ timeout: 20_000 });
  expect((await strength()).colors).toBeLessThan(all.colors / 2);
  // Closed at once, nothing goes on being read for it.
  await page.keyboard.press("Escape");
  await expect(picture).toHaveCount(0);
  await keep.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keep as Picture" })).toHaveCount(0);
  let fetched = 0;
  page.on("request", () => {
    fetched++;
  });
  await page.waitForTimeout(600);
  expect(fetched).toBeLessThan(5);
});

test("with less motion it is there without a flight", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page, "app-everything--museum");
  const flights = await page.evaluate(async () => {
    let most = 0;
    const area = document.querySelector<HTMLElement>(".sq-shell-grid-area");
    document.querySelector<HTMLElement>('[aria-label="See Everything"]')?.click();
    while (area?.dataset.wall !== "everything") {
      most += area?.dataset.wall === "zooming" ? 1 : 0;
      await new Promise(requestAnimationFrame);
    }
    return most;
  });
  expect(flights).toBe(0);
  await page.keyboard.press("Escape");
  await reads(page, "grid");
});

test("a picture that is ready only later comes to its place", async ({ page }) => {
  const late = "**/samples/grid/**";
  const asked = new Set<string>();
  await page.route(late, (route) => {
    asked.add(route.request().url());
    return route.fulfill({ status: 404 });
  });
  await openStory(page, "app-everything--museum");
  await open(page);
  const pictures = () =>
    page.evaluate(() =>
      Number(document.querySelector<HTMLElement>(".sq-wall canvas")?.dataset.pictures),
    );
  // Every one was asked for and had none, but for the note and the link, which show their words.
  const { count } = await grid(page);
  await expect.poll(() => asked.size, { timeout: 20_000 }).toBe(count - 2);
  await page.waitForTimeout(300);
  expect(await pictures()).toBe(2);
  await page.unroute(late);
  const [one, two] = await answer(page, "by_color");
  await page.evaluate(
    (ids) => window.__everything?.library.mediaReady(ids as never[], ["thumbnail"]),
    [one, two],
  );
  await expect.poll(pictures).toBe(4);
});

for (const every of [1, 3])
  test(`of many things ${every === 1 ? "all" : "a third of the"} small pictures come in a few answers`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const asked: string[] = [];
    const seen = new Set<string>();
    const isGiven = (id: string) => id.charCodeAt(id.length - 1) % every === 0;
    await page.route("**/small/**", (route) => {
      const url = new URL(route.request().url());
      const side = Number(url.pathname.split("/").at(-1));
      const ids = (url.searchParams.get("ids") ?? "").split(",");
      asked.push(url.href);
      const cell = side * side * 4;
      const body = Buffer.alloc(ids.length * (1 + cell));
      ids.forEach((id, i) => {
        seen.add(id);
        if (!isGiven(id)) return;
        body[i] = 1;
        // Red, and nothing in the fourth byte.
        const from = ids.length + i * cell;
        for (let at = from; at < from + cell; at += 4) body[at] = 255;
      });
      return route.fulfill({ body, contentType: "application/octet-stream" });
    });
    await openStory(page, "app-everything--small");
    await button(page).click();
    // A note or a link has no picture to show, whatever is answered for it, and stands there in words.
    const { pictured, words } = await page.evaluate(async () => {
      const pictured: string[] = [];
      let words = 0;
      for (let cursor: string | undefined; ; ) {
        const got: { rows: readonly (readonly [string, number, number, unknown])[] } & {
          nextCursor?: string | null;
        } = (await window.__everything?.client.call("items.query", {
          sort: "by_color",
          ...(cursor ? { cursor } : {}),
        })) ?? { rows: [] };
        for (const [id, w, h] of got.rows) {
          if (w > 0 && h > 0) pictured.push(id);
          else words++;
        }
        if (!got.nextCursor) break;
        cursor = got.nextCursor;
      }
      return { pictured, words };
    });
    expect(pictured.length).toBeGreaterThan(1500);
    const wanted = pictured.filter(isGiven).length;
    expect(wanted).toBeGreaterThan(pictured.length / (every + 1));
    // The wall is there, everyone's was asked for, and those that were given are on it. How long a
    // few thousand pictures take is not what is asked here: nearly all of the test's time is theirs,
    // and what is left says which of the three did not come.
    await expect
      .poll(
        async () => ({
          wall: await at(page),
          unasked: pictured.filter((id) => !seen.has(id)).length,
          pictures: await page.evaluate(() =>
            Number(document.querySelector<HTMLElement>(".sq-wall canvas")?.dataset.pictures),
          ),
        }),
        { timeout: 100_000 },
      )
      .toEqual({ wall: "everything", unasked: 0, pictures: wanted + words });
    // Those of the cards in sight are asked for one by one, for they fly there now.
    expect(asked.length).toBeLessThan(250);
  });

test("a host whose small pictures fail is not asked again, and each comes by itself", async ({
  page,
}) => {
  let asked = 0;
  await page.route("**/small/**", (route) => {
    asked++;
    return route.fulfill({ status: 404 });
  });
  await openStory(page, "app-everything--small");
  await open(page);
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(asked).toBeLessThan(10);
});
