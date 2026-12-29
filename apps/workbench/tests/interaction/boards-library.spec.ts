import { expect, type Page, test } from "@playwright/test";
import type { BoardNode, ItemID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// The library beside an open board, and what comes to the board from outside the window. Measured by
// what the core was sent and by what is on the board in the core afterwards. Drags from outside and
// pastes are the page's own events with built DataTransfer objects: nothing reaches the system.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) =>
  board(page).getByRole("listbox", { name: /Poster wall|Untitled|^A$/ });
const panel = (page: Page) => board(page).getByRole("complementary", { name: "Library" });
const cards = (page: Page) => panel(page).locator(".sq-grid-card");
const field = (page: Page) => panel(page).getByRole("searchbox");
const kept = (page: Page) => board(page).locator(".sq-node[data-kept]");
/** A toast's title, which ends as a sentence for a screen reader. */
const toast = (page: Page, words: string) =>
  page
    .locator(".sq-toast")
    .getByText(new RegExp(`^${words}\\.?$`))
    .first();

const nodes = (page: Page, name = "Poster wall"): Promise<BoardNode[]> =>
  page.evaluate(async (wanted) => {
    const m = window.__boards;
    if (!m) throw new Error("no story");
    const { boards } = await m.client.call("boards.list", {});
    const found = boards.find((b) => b.name === wanted);
    if (!found) throw new Error(`no board ${wanted}`);
    return (await m.client.call("boards.get", { id: found.id })).nodes;
  }, name);
/** What the window sent that changes something, since the last `forget`. */
const sent = (page: Page) =>
  page.evaluate(() =>
    (window.__boards?.sent ?? [])
      .filter(
        (s) =>
          /^(boards|history|items|collections)\./.test(s.command) &&
          !/\.(list|get|query|media|similar|imageText)$/.test(s.command),
      )
      .map((s) => s.command),
  );
const forget = (page: Page) =>
  page.evaluate(() => {
    if (window.__boards) window.__boards.sent.length = 0;
  });
/** How many items the library holds, and how many the Trash. */
const held = (page: Page) =>
  page.evaluate(async () => {
    const call = window.__boards?.client.call;
    if (!call) throw new Error("no story");
    const [all, trash] = await Promise.all([
      call("items.query", { filter: {} }),
      call("items.query", { filter: { scope: "trash" } }),
    ]);
    return { all: all.total, trash: trash.total };
  });
async function still(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await still(page);
}
async function openPanel(page: Page): Promise<void> {
  await page.keyboard.press("Meta+f");
  await expect(field(page)).toBeFocused();
  await expect(cards(page).nth(5)).toBeVisible();
  await still(page);
}
async function middleOf(page: Page, n: number): Promise<{ x: number; y: number }> {
  const box = await cards(page).nth(n).boundingBox();
  if (!box) throw new Error("no card");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** The item a card shows, by its place in the library's order. */
async function itemOf(page: Page, n: number): Promise<ItemID | undefined> {
  const at = Number(await cards(page).nth(n).getAttribute("data-idx"));
  return page.evaluate(async (i) => {
    const r = await window.__boards?.client.call("items.query", { filter: {}, sort: "newest" });
    return r?.rows[i]?.[0];
  }, at);
}
const overlap = (a: BoardNode, b: BoardNode) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("⌘F opens the library beside the board with the keys in its search, and Escape goes to the board before it closes it", async ({
  page,
}) => {
  await open(page, "open");
  await expect(panel(page)).toBeHidden();
  await openPanel(page);
  // Everything on the board stands clear of the panel.
  const beside = await panel(page).boundingBox();
  for (const box of await board(page).locator(".sq-node--item").all()) {
    const b = await box.boundingBox();
    expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThan(beside?.x ?? 0);
  }
  await page.keyboard.press("Escape");
  await expect(surface(page)).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  expect(await sent(page)).toEqual([]);
});

test("Add opens it too, its close button gives the board the room and the keys back, and a search is kept", async ({
  page,
}) => {
  await open(page, "open");
  const first = board(page).locator(".sq-node--item").first();
  const before = await first.boundingBox();
  await page.mouse.move(400, 60);
  await board(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("tile");
  await expect.poll(() => cards(page).count()).toBeLessThan(10);
  await still(page);
  expect((await first.boundingBox())?.width).toBeLessThan(before?.width ?? 0);
  await panel(page).getByRole("button", { name: "Close Library" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(surface(page)).toBeFocused();
  await still(page);
  expect((await first.boundingBox())?.width).toBeCloseTo(before?.width ?? 0, 0);
  await page.keyboard.press("Meta+f");
  await expect(field(page)).toHaveValue("tile");
});

test("Return puts a card beside what is there, chosen and marked, and the keys stay in the panel; Undo leaves it in the library", async ({
  page,
}) => {
  await open(page, "open");
  await openPanel(page);
  const [before, library] = [await nodes(page), await held(page)];
  await forget(page);
  const id = await itemOf(page, 3);
  await cards(page).nth(3).click();
  await expect(cards(page).nth(3).locator(".sq-grid-tick")).toBeHidden();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  const added = (await nodes(page)).find((n) => !before.some((b) => b.id === n.id)) as BoardNode;
  expect(added.item?.itemId).toBe(id);
  expect(before.some((n) => overlap(n, added))).toBe(false);
  await expect(board(page).locator(`[data-node-id="${added.id}"]`)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await panel(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await expect(cards(page).nth(3)).toHaveAccessibleDescription("On this board");
  await expect(cards(page).nth(3).locator(".sq-card-source")).toBeVisible();
  // Seen whole, clear of the panel.
  await still(page);
  const box = await board(page).locator(`[data-node-id="${added.id}"]`).boundingBox();
  const beside = await panel(page).boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThan(beside?.x ?? 0);
  expect(await sent(page)).toEqual(["boards.addItems"]);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length);
  expect(await sent(page)).toEqual(["boards.addItems", "history.undo"]);
  expect(await held(page)).toEqual(library);
});

test("a search that finds nothing can be cleared, and an empty library says that it is", async ({
  page,
}) => {
  await open(page, "open");
  await openPanel(page);
  await page.keyboard.type("nothing like this");
  await expect(panel(page).getByRole("heading")).toHaveText("No results for “nothing like this”");
  await panel(page).getByRole("button", { name: "Clear Search" }).last().click();
  await expect(cards(page).nth(5)).toBeVisible();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await openStory(page, "app-boards--open-bare");
  await expect(panel(page).getByRole("heading")).toHaveText("Your library is empty");
  await expect(panel(page).getByRole("button", { name: "Clear Search" })).toHaveCount(0);
});

test("Space does nothing in the panel, and no more than a board holds is added", async ({
  page,
}) => {
  await open(page, "open");
  await openPanel(page);
  await forget(page);
  await cards(page).nth(3).click();
  await page.keyboard.press("Space");
  await still(page);
  expect(await sent(page)).toEqual([]);
  await open(page, "open-nearly-full");
  await openPanel(page);
  await forget(page);
  await cards(page).nth(0).click();
  for (const n of [1, 2, 3])
    await cards(page)
      .nth(n)
      .click({ modifiers: ["Meta"] });
  await page.keyboard.press("Enter");
  await expect(toast(page, "Only 3 more things fit on this board")).toBeVisible();
  expect(await sent(page)).toEqual([]);
});

test("cards dragged out of the panel land together where they are let go, in one step", async ({
  page,
}) => {
  await open(page, "open");
  await openPanel(page);
  const before = await nodes(page);
  await cards(page).nth(1).click();
  for (const n of [3, 4])
    await cards(page)
      .nth(n)
      .click({ modifiers: ["Meta"] });
  const wanted = await Promise.all([1, 3, 4].map((n) => itemOf(page, n)));
  await forget(page);
  const from = await middleOf(page, 3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 60, from.y + 10, { steps: 4 });
  await page.mouse.move(400, 640, { steps: 6 });
  await expect(panel(page)).toHaveCSS("opacity", "0.25");
  expect(await sent(page)).toEqual([]);
  await page.mouse.up();
  await expect(panel(page)).toHaveCSS("opacity", "1");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 3);
  const added = (await nodes(page)).filter((n) => !before.some((b) => b.id === n.id));
  expect(added.map((n) => n.item?.itemId).sort()).toEqual([...wanted].sort());
  for (const [i, a] of added.entries())
    for (const b of added.slice(i + 1)) expect(overlap(a, b)).toBe(false);
  expect(await sent(page)).toEqual(["boards.applyOps"]);
  // They are the board's now, and chosen there.
  await expect(cards(page).locator("[aria-selected='true']")).toHaveCount(0);
  await expect(surface(page).locator("[aria-selected='true']")).toHaveCount(3);
});

test("a card taken back to the panel, or let go with Escape, is not added", async ({ page }) => {
  await open(page, "open");
  await openPanel(page);
  await forget(page);
  const from = await middleOf(page, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(400, 500, { steps: 8 });
  await expect(panel(page)).toHaveCSS("opacity", "0.25");
  await page.mouse.move(from.x, from.y + 60, { steps: 8 });
  await expect(panel(page)).toHaveCSS("opacity", "1");
  await page.mouse.up();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(400, 500, { steps: 8 });
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCSS("opacity", "1");
  await page.mouse.up();
  await still(page);
  expect(await sent(page)).toEqual([]);
  await expect(board(page)).toBeVisible();
});

test("in a small window the panel leaves while a card is carried, and what lands under its place is brought out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await open(page, "open");
  await openPanel(page);
  const before = await nodes(page);
  const from = await middleOf(page, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(300, 300, { steps: 6 });
  await expect(panel(page)).toHaveCSS("opacity", "0");
  await page.mouse.move(560, 300, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  const added = (await nodes(page)).find((n) => !before.some((b) => b.id === n.id));
  await still(page);
  const beside = await panel(page).boundingBox();
  await expect
    .poll(async () => {
      const b = await board(page).locator(`[data-node-id="${added?.id}"]`).boundingBox();
      return (b?.x ?? 0) + (b?.width ?? 0) <= (beside?.x ?? 0);
    })
    .toBe(true);
});

// ------------------------------------------------------------ from outside the window

interface Given {
  /** Pictures drawn here: each its own, by its color. */
  pictures?: { name: string; width: number; height: number; color: string }[];
  /** Files that are no picture. */
  others?: string[];
  links?: string[];
  text?: string;
}
type Step = "dragenter" | "dragover" | "drop" | "dragleave";

/**
 * A drag from outside, or a paste, as the page sees it; or pictures the library has already. The
 * same words make the same files.
 */
async function bring(
  page: Page,
  given: Given,
  how: { at: { x: number; y: number }; steps: Step[] } | "paste" | "library",
): Promise<void> {
  await page.evaluate(
    async ({ given, how }) => {
      const dt = new DataTransfer();
      for (const p of given.pictures ?? []) {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [p.width, p.height];
        const g = canvas.getContext("2d");
        if (!g) throw new Error("no canvas");
        g.fillStyle = p.color;
        g.fillRect(0, 0, p.width, p.height);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
        if (blob) dt.items.add(new File([blob], p.name, { type: "image/png" }));
      }
      for (const name of given.others ?? [])
        dt.items.add(new File(["words"], name, { type: "text/plain" }));
      if (given.links) dt.setData("text/uri-list", given.links.join("\r\n"));
      if (given.text !== undefined) dt.setData("text/plain", given.text);
      if (how === "library") {
        for (const file of dt.files) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const base64 = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
          await window.__boards?.client.call("items.add", {
            inputs: [{ kind: "data", mime: file.type, base64, fileName: file.name }],
          });
        }
        return;
      }
      if (how === "paste") {
        (document.activeElement ?? document.body).dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
        );
        return;
      }
      const at = { clientX: how.at.x, clientY: how.at.y };
      const el = document.elementFromPoint(at.clientX, at.clientY) ?? document.body;
      for (const type of how.steps)
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
        );
    },
    { given, how },
  );
}
const DROP: Step[] = ["dragenter", "dragover", "drop"];
const FREE = { x: 640, y: 700 };
const RED = { name: "red.png", width: 600, height: 300, color: "#b3402e" };
const BLUE = { name: "blue.png", width: 300, height: 600, color: "#2f5d9b" };
/** The core takes this long to save. */
const slow = (page: Page, ms: number) =>
  page.evaluate(
    (wait) =>
      window.__boards?.library.setLatency((command) => (command === "items.add" ? wait : 0)),
    ms,
  );

test("a file held over the board shows its place, which goes when it is taken away again", async ({
  page,
}) => {
  await open(page, "open");
  await forget(page);
  const lifted = board(page).locator(".sq-node[data-lifted]");
  await bring(page, { pictures: [RED] }, { at: FREE, steps: ["dragenter", "dragover"] });
  await expect(lifted).toHaveCount(1);
  await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: ["dragleave"] });
  await expect(lifted).toHaveCount(0);
  await still(page);
  expect(await sent(page)).toEqual([]);
});

test("a dropped file has its place at once, in its shape, and its picture there once it is saved; Undo leaves it in the library", async ({
  page,
}) => {
  await open(page, "open");
  const [before, library] = [await nodes(page), await held(page)];
  await slow(page, 900);
  await forget(page);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: DROP });
  await expect(kept(page)).toHaveCount(1);
  await expect(kept(page)).toHaveAccessibleName("Being saved");
  const place = await kept(page).boundingBox();
  expect((place?.width ?? 0) / (place?.height ?? 1)).toBeCloseTo(2, 1);
  // Nothing is on the board before it is in the library.
  expect(await nodes(page)).toHaveLength(before.length);
  await expect(kept(page)).toHaveCount(0);
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  const added = (await nodes(page)).find((n) => !before.some((b) => b.id === n.id)) as BoardNode;
  const here = board(page).locator(`[data-node-id="${added.id}"]`);
  await expect(here.locator("img[data-loaded]").first()).toBeVisible();
  const box = await here.boundingBox();
  expect(box?.x).toBeCloseTo(place?.x ?? 0, 0);
  expect(box?.width).toBeCloseTo(place?.width ?? 0, 0);
  await expect(toast(page, "Saved to your library")).toBeVisible();
  expect(await sent(page)).toEqual(["items.add", "boards.applyOps"]);
  expect(await held(page)).toEqual({ ...library, all: library.all + 1 });
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length);
  expect(await held(page)).toEqual({ ...library, all: library.all + 1 });
});

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
/** What is asked for before its picture is there is answered so: none is made yet, or it is none. */
const LATE = {
  "a PDF": { kind: "file", mime: "application/pdf", first: { status: 404 } },
  "a video": { kind: "video", mime: "video/mp4", first: { status: 404 } },
  "a file whose first picture failed": {
    kind: "file",
    mime: "image/tiff",
    first: { status: 200, contentType: "image/png", body: "no picture" },
  },
} as const;
for (const [what, { first, ...kind }] of Object.entries(LATE))
  test(`${what} on a board shows its words until its picture comes, which then stays`, async ({
    page,
  }) => {
    // Once the core has said that its media is ready, its address has a version.
    await page.route(/\/samples\/none\//, (route) =>
      route.fulfill(
        /[?&]v=/.test(route.request().url()) ? { contentType: "image/png", body: PIXEL } : first,
      ),
    );
    await open(page, "open");
    const placed = (await nodes(page)).find((n) => n.item);
    const id = placed?.item?.itemId as ItemID;
    // The window is opened anew, on a thing that has no picture yet.
    await page.evaluate(
      ({ id, kind }) => {
        const row = window.__boards?.library.tables.item.get(id);
        if (row) Object.assign(row, kind, { sourceUrl: undefined, fileName: "Catalog" });
        window.__boards?.again();
      },
      { id, kind },
    );
    const here = board(page).locator(`[data-node-id="${placed?.id}"]`);
    await expect(here.locator(".sq-grid-words")).toBeVisible();
    await page.evaluate((id) => window.__boards?.library.mediaReady([id], ["thumbnail"]), id);
    await expect(here.locator(".sq-grid-words")).toHaveCount(0);
    // What drew the words goes a moment later, and took the picture with it.
    await page.waitForTimeout(300);
    await expect(here.locator("img[data-loaded]").first()).toBeVisible();
  });

test("a thing whose size comes only after it was placed gets its own shape, and one Undo takes both back", async ({
  page,
}) => {
  await open(page, "open");
  await bring(page, { pictures: [RED] }, "library");
  /** What the core knows of the file, told as it tells it. */
  const measured = (width: number, height: number) =>
    page.evaluate(
      ({ width, height }) => {
        const library = window.__boards?.library;
        const row = [...(library?.tables.item.values() ?? [])].find(
          (i) => i.fileName === "red.png",
        );
        if (!row) throw new Error("no such item");
        Object.assign(row, { width, height });
        library?.mediaReady([row.id], ["thumbnail"]);
      },
      { width, height },
    );
  await measured(0, 0);
  const before = await nodes(page);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: DROP });
  // The place is kept for some seconds, and then it is put down as things of no known shape are.
  await expect
    .poll(async () => (await nodes(page)).length, { timeout: 15_000 })
    .toBe(before.length + 1);
  const it = async () => (await nodes(page)).find((n) => !before.some((b) => b.id === n.id));
  const put = (await it()) as BoardNode;
  expect(put.w / put.h).toBeCloseTo(4 / 3, 1);
  await measured(300, 600);
  await expect
    .poll(async () => ((await it())?.w ?? 0) / ((await it())?.h ?? 1))
    .toBeCloseTo(0.5, 1);
  const now = (await it()) as BoardNode;
  expect(Math.abs(now.x + now.w / 2 - (put.x + put.w / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(now.y + now.h / 2 - (put.y + put.h / 2))).toBeLessThanOrEqual(1);
  await still(page);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length);
});

test("a file the library has already is placed and nothing is said; one in the Trash comes out of it", async ({
  page,
}) => {
  await open(page, "open");
  await bring(page, { pictures: [RED] }, "library");
  const [before, library] = [await nodes(page), await held(page)];
  await forget(page);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: DROP });
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  await still(page);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  expect(await held(page)).toEqual(library);
  const id = (await nodes(page)).at(-1)?.item?.itemId as ItemID;
  await page.evaluate(
    (itemId) => window.__boards?.agent.call("items.trash", { ids: [itemId] }),
    id,
  );
  expect((await held(page)).trash).toBe(library.trash + 1);
  await forget(page);
  await bring(page, { pictures: [RED] }, { at: { x: 900, y: 700 }, steps: DROP });
  await expect(toast(page, "Restored 1 item")).toBeVisible();
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 2);
  expect(await sent(page)).toEqual(["items.add", "items.restore", "boards.applyOps"]);
  expect(await held(page)).toEqual(library);
});

test("what cannot be saved loses its place and is named; the rest stays", async ({ page }) => {
  await open(page, "open");
  const before = await nodes(page);
  await slow(page, 600);
  await bring(page, { pictures: [RED], others: ["notes.txt"] }, { at: FREE, steps: DROP });
  await expect(kept(page)).toHaveCount(2);
  await expect(kept(page)).toHaveCount(0);
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  await expect(toast(page, "Saved to your library")).toBeVisible();
  await expect(page.getByText("Could not add notes.txt")).toBeVisible();
  // Nothing at all could be saved.
  await forget(page);
  await bring(page, { others: ["more.txt"] }, { at: FREE, steps: DROP });
  await expect(page.getByText("Could not add more.txt")).toBeVisible();
  await expect(kept(page)).toHaveCount(0);
  expect(await nodes(page)).toHaveLength(before.length + 1);
  expect(await sent(page)).toEqual([]);
});

test("a board closed while a file is being saved: it is in the library, and not on the board", async ({
  page,
}) => {
  await open(page, "open");
  const [before, library] = [await nodes(page), await held(page)];
  await slow(page, 900);
  await bring(page, { pictures: [BLUE] }, { at: FREE, steps: DROP });
  await expect(kept(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  await expect(toast(page, "Saved to your library")).toBeVisible();
  expect((await held(page)).all).toBe(library.all + 1);
  expect(await nodes(page)).toHaveLength(before.length);
});

test("more than the board can hold is refused whole, with the number that fits, before anything is saved", async ({
  page,
}) => {
  await open(page, "open-nearly-full");
  const before = await nodes(page);
  await forget(page);
  const four = ["#111", "#222", "#333", "#444"].map((color, i) => ({
    ...RED,
    color,
    name: `${i}.png`,
  }));
  await bring(page, { pictures: four }, { at: FREE, steps: DROP });
  await expect(toast(page, "Only 3 more things fit on this board")).toBeVisible();
  await expect(kept(page)).toHaveCount(0);
  expect(await sent(page)).toEqual([]);
  expect(await nodes(page)).toHaveLength(before.length);
});

test("pasted, a picture lands in a free place in view, an address as its link and words as words", async ({
  page,
}) => {
  await open(page, "open");
  const before = await nodes(page);
  await bring(page, { pictures: [BLUE] }, "paste");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  const picture = (await nodes(page)).at(-1) as BoardNode;
  for (const n of before) expect(overlap(picture, n)).toBe(false);
  await still(page);
  await expect(board(page).locator(`[data-node-id="${picture.id}"]`)).toBeInViewport({
    ratio: 0.99,
  });
  expect(picture.w / picture.h).toBeCloseTo(0.5, 2);
  await forget(page);
  await bring(page, { text: "https://example.com/type" }, "paste");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 2);
  const link = (await nodes(page)).at(-1)?.item?.itemId as ItemID;
  const saved = await page.evaluate(
    (id) => window.__boards?.client.call("items.get", { ids: [id] }),
    link,
  );
  expect(saved?.items[0]).toMatchObject({ kind: "url", sourceUrl: "https://example.com/type" });
  await forget(page);
  await bring(page, { text: "  Quiet type,\nloud color  " }, "paste");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 3);
  const all = await nodes(page);
  const text = all.at(-1) as BoardNode;
  expect(text.text?.text).toBe("Quiet type,\nloud color");
  for (const n of all.slice(0, -1)) expect(overlap(text, n)).toBe(false);
  expect(await sent(page)).toEqual(["boards.applyOps"]);
  // In the panel's search a paste is the field's own.
  await openPanel(page);
  await forget(page);
  await bring(page, { text: "blue" }, "paste");
  await still(page);
  expect(await sent(page)).toEqual([]);
  expect(await nodes(page)).toHaveLength(before.length + 3);
});

test("in the Mac app files come by their paths, a picture from a page with its address, and what is carried is let go of", async ({
  page,
}) => {
  await open(page, "open-mac");
  const before = await nodes(page);
  await page.evaluate(() => {
    if (window.__boards)
      window.__boards.carried = {
        paths: ["/tmp/scratch/poster.png"],
        source: { url: "https://example.com/posters", title: "Posters" },
      };
  });
  await forget(page);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: DROP });
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 1);
  expect(await sent(page)).toEqual(["items.add", "boards.applyOps"]);
  const input = await page.evaluate(
    () => window.__boards?.sent.find((s) => s.command === "items.add")?.input,
  );
  expect(input).toEqual({
    inputs: [
      {
        kind: "file",
        path: "/tmp/scratch/poster.png",
        sourceUrl: "https://example.com/posters",
        sourceTitle: "Posters",
      },
    ],
  });
  expect(await page.evaluate(() => window.__boards?.released)).toBe(1);
  // It has the shape it was saved with, whatever was expected.
  const added = (await nodes(page)).at(-1) as BoardNode;
  const item = await page.evaluate(
    (id) => window.__boards?.client.call("items.get", { ids: [id] }),
    added.item?.itemId as ItemID,
  );
  const { width = 0, height = 1 } = item?.items[0] ?? {};
  expect(added.w / added.h).toBeCloseTo(width / height, 1);
  // A browser promised a second picture that never came.
  await page.evaluate(() => {
    if (window.__boards) window.__boards.carried = { paths: ["/tmp/scratch/two.png"], missing: 1 };
  });
  await bring(page, { pictures: [RED, BLUE] }, { at: FREE, steps: DROP });
  await expect(page.getByText(/^Could not add 1 file/)).toBeVisible();
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length + 2);
  await expect(kept(page)).toHaveCount(0);
});

test("over an open item the board takes nothing", async ({ page }) => {
  await open(page, "open");
  const thing = board(page).locator(".sq-node--item").first();
  await thing.dblclick();
  await expect(page.locator(".sq-morph")).toBeVisible();
  await forget(page);
  await bring(page, { pictures: [RED] }, { at: FREE, steps: DROP });
  await bring(page, { pictures: [RED] }, "paste");
  await page.keyboard.press("Escape");
  await expect(surface(page)).toBeFocused();
  expect(await sent(page)).toEqual([]);
});

test("cards that just fit stand still beside a scroll bar that always shows", async ({ page }) => {
  // Only where the system shows them, as GitHub's Macs do: elsewhere a bar takes no room.
  await open(page, "open");
  await openPanel(page);
  await page.keyboard.type("blue");
  await expect(cards(page)).toHaveCount(9);
  for (let height = 636; height <= 684; height += 6) {
    await page.setViewportSize({ width: 1280, height });
    const wide = await panel(page)
      .locator(".sq-grid")
      .evaluate(async (el) => {
        const seen: number[] = [];
        for (let i = 0; i < 8; i++) {
          await new Promise(requestAnimationFrame);
          seen.push(el.clientWidth);
        }
        return seen.slice(3);
      });
    expect(new Set(wide).size, `${height} px high: ${wide}`).toBe(1);
  }
});
