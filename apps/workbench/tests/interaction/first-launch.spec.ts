// The first launch (round 14, R14-2): the empty library's start and its three ways in, the drop
// over it, and the sample library opened and left at run time, against a stand-in host whose
// person's library is one mock core and whose `sampleLibrary` makes a fresh second one. Drags and
// pastes are the page's own events with built DataTransfer objects: nothing reaches the system.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const story = (name: string) => `app-first-launch--${name}`;
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const start = (page: Page) => page.locator(".sq-shell-start");
const note = (page: Page) => page.getByRole("note", { name: "Sample library" });
const ways = (page: Page) => start(page).getByRole("button");
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
/** Saves in the person's own library, as its core counts them (the Trash left out). */
const realCount = (page: Page) =>
  page.evaluate(async () => {
    const r = await window.__firstLaunch?.client.call("items.query", {
      filter: { scope: "library" },
      limit: 1,
    });
    return r?.total ?? -1;
  });
const front = (page: Page) => page.locator(FRONT_TOAST).first();

async function open(page: Page, name: string): Promise<void> {
  await openStory(page, story(name));
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
}

/** Opens the samples from the start; their All's count (200 seeded, some hidden or trashed). */
async function trySamples(page: Page): Promise<number> {
  await page.getByRole("button", { name: "Try the Sample Library" }).click();
  await expect(note(page)).toBeVisible();
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  return total(page);
}

async function palette(page: Page, label: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByRole("combobox", {
    name: "Search items, collections, tags and commands",
  });
  await expect(field).toBeFocused();
  await field.fill(label);
  // The list still holds every command until the core has answered the words, and then closes up: a
  // click made as it does lands where the row was.
  await expect(page.getByRole("option", { name: "Go to Collections" })).toHaveCount(0);
  await page.getByRole("option", { name: label }).click();
}

/** Files from outside held over `selector` (dragenter and dragover, as a drag from Finder). */
async function dragOver(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(sel);
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" }));
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.7 };
    for (const type of ["dragenter", "dragover"]) {
      el.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
      );
    }
  }, selector);
}

async function pasteFile(page: Page): Promise<void> {
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "chair.png", { type: "image/png" }));
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
}

test("the empty library starts with three ways in; two open Settings on Browser and Agents", async ({
  page,
}) => {
  await open(page, "empty");
  await expect(start(page).getByRole("heading", { name: "Start your library" })).toBeVisible();
  await expect(start(page)).toContainText("Drop pictures here, paste one, or choose Add.");
  await expect(ways(page)).toHaveText([
    "Save from Your Browser",
    "Connect an Agent App",
    "Try the Sample Library",
  ]);
  for (const [words, pageName] of [
    ["Save from Your Browser", "Browser"],
    ["Connect an Agent App", "Agents"],
  ] as const) {
    await ways(page).filter({ hasText: words }).click();
    await expect(settings(page)).toBeVisible();
    await expect(settings(page).locator("[aria-current='page']")).toHaveText(pageName);
    await page.keyboard.press("Escape");
    await expect(settings(page)).toBeHidden();
  }
});

test("where the samples cannot open, two buttons and no palette command", async ({ page }) => {
  await open(page, "no-samples");
  await expect(ways(page)).toHaveText(["Save from Your Browser", "Connect an Agent App"]);
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByRole("combobox", {
    name: "Search items, collections, tags and commands",
  });
  await field.fill("sample library");
  await expect(page.getByRole("option", { name: "Try the Sample Library" })).toHaveCount(0);
});

test("Try opens the samples with the note; Leave returns to the person's All; changes are gone", async ({
  page,
}) => {
  await open(page, "empty");
  const shown = await trySamples(page);
  await expect(note(page)).toContainText("Pictures to try Squurl with. Changes here are not kept.");
  await expect(start(page)).toHaveCount(0);
  // A change in the samples: the first card to the Trash.
  await page.locator(".sq-grid-card").first().click();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect.poll(() => total(page)).toBe(shown - 1);
  await note(page).getByRole("button", { name: "Leave" }).click();
  await expect(note(page)).toHaveCount(0);
  await expect(start(page)).toBeVisible();
  expect(await page.evaluate(() => window.__firstLaunch?.closed)).toBe(1);
  // Try again: a fresh core, every sample back.
  expect(await trySamples(page)).toBe(shown);
  expect(await page.evaluate(() => window.__firstLaunch?.samples.length)).toBe(2);
  expect(await realCount(page)).toBe(0);
});

test("adding while the samples are open goes to the person's library; Show leaves and selects it", async ({
  page,
}) => {
  await open(page, "empty");
  const shown = await trySamples(page);
  await pasteFile(page);
  const toast = front(page);
  await expect(toast).toContainText("Added 1 item to your library");
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect.poll(() => realCount(page)).toBe(1);
  expect(await total(page)).toBe(shown);
  await toast.getByRole("button", { name: "Show" }).click();
  await expect(note(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(1);
  await expect(page.locator(".sq-grid-card[aria-selected='true']")).toHaveCount(1);
});

test("Settings counts the person's library while the samples show; the palette opens and leaves them", async ({
  page,
}) => {
  await open(page, "with-saves");
  await palette(page, "Try the Sample Library");
  await expect(note(page)).toBeVisible();
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page)).toContainText("12 items");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeHidden();
  await palette(page, "Leave the Sample Library");
  await expect(note(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(12);
});

test("Cmd+Z in the samples leaves a change to the person's library; it undoes again after Leave", async ({
  page,
}) => {
  await open(page, "with-saves");
  await page.locator(".sq-grid-card").first().click();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect.poll(() => realCount(page)).toBe(11);
  await palette(page, "Try the Sample Library");
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  const shown = await total(page);
  await page.locator(".sq-grid-card").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  // Guard: Cmd+Z must not undo the sample library; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await realCount(page)).toBe(11);
  expect(await total(page)).toBe(shown);
  await note(page).getByRole("button", { name: "Leave" }).click();
  await expect.poll(() => total(page)).toBe(11);
  await page.locator(".sq-grid-card").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => realCount(page)).toBe(12);
});

test("a search made in the samples is not kept; one in the person's library is", async ({
  page,
}) => {
  await open(page, "empty");
  const kept = () =>
    page.evaluate(() =>
      Object.entries(window.__storyPreferencesKept?.initial ?? {})
        .filter(([k]) => k.startsWith("search.recent"))
        .map(([, v]) => v)
        .join(" "),
    );
  await trySamples(page);
  const search = page.getByRole("searchbox", { name: "Search this view" });
  await search.fill("poster");
  await search.press("Enter");
  // Guard: a search in the samples is not kept; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await kept()).not.toContain("poster");
  await note(page).getByRole("button", { name: "Leave" }).click();
  await expect(start(page)).toBeVisible();
  await search.fill("chair");
  await search.press("Enter");
  await expect.poll(kept).toContain("chair");
  expect(await kept()).not.toContain("poster");
});

test("a drop over the empty library draws the edge and its words; over cards, the capsule", async ({
  page,
}) => {
  await open(page, "empty");
  await dragOver(page, ".sq-shell-grid-area");
  await expect(page.locator(".sq-shell-drop-edge")).toBeVisible();
  await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add to your library");
  await open(page, "with-saves");
  await dragOver(page, ".sq-shell-grid");
  await expect(page.locator(".sq-shell-drop-label")).toHaveText("Drop to add to your library");
  await expect(page.locator(".sq-shell-drop-edge")).toHaveCount(0);
});

test("a samples core that does not start says so, and the window stays on the person's library", async ({
  page,
}) => {
  await open(page, "failing");
  await page.getByRole("button", { name: "Try the Sample Library" }).click();
  await expect(front(page)).toContainText("Could not open the sample library");
  await expect(note(page)).toHaveCount(0);
  await expect(start(page)).toBeVisible();
});

test("at the smallest window the buttons stack, 200 wide, and the start stays in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await open(page, "empty");
  const boxes = await ways(page).evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect),
  );
  expect(boxes.map((b) => Math.round(b.width))).toEqual([200, 200, 200]);
  expect(new Set(boxes.map((b) => Math.round(b.left))).size).toBe(1);
  for (const part of [".sq-shell-start-mark", ".sq-shell-state-title", ".sq-shell-state-text"]) {
    await expect(start(page).locator(part)).toBeInViewport({ ratio: 1 });
  }
  // At 1280 the row fits again.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect
    .poll(() =>
      ways(page).evaluateAll((els) => new Set(els.map((e) => e.getBoundingClientRect().top)).size),
    )
    .toBe(1);
  // The samples' note leaves the rail's list at least three rows (RS1).
  await page.setViewportSize({ width: 720, height: 500 });
  await trySamples(page);
  const rows = await page.locator(".sq-shell-rail-list").evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll(".sq-rail-row")).filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= box.top - 1 && b.bottom <= box.bottom + 1;
    }).length;
  });
  expect(rows).toBeGreaterThanOrEqual(3);
});

const focusInWindow = (page: Page) =>
  page.evaluate(() => !!document.activeElement && document.activeElement !== document.body);

test("the focus stays in the window as Try and Leave go; a double click on Try opens one core", async ({
  page,
}) => {
  await open(page, "empty");
  await page.getByRole("button", { name: "Try the Sample Library" }).focus();
  await page.keyboard.press("Enter");
  await expect(note(page)).toBeVisible();
  await expect.poll(() => focusInWindow(page)).toBe(true);
  await note(page).getByRole("button", { name: "Leave" }).focus();
  await page.keyboard.press("Enter");
  await expect(start(page)).toBeVisible();
  await expect.poll(() => focusInWindow(page)).toBe(true);
  await page.getByRole("button", { name: "Try the Sample Library" }).dblclick();
  await expect(note(page)).toBeVisible();
  expect(await page.evaluate(() => window.__firstLaunch?.samples.length)).toBe(2);
});

test("a drop on a sample collection's row goes to the person's library; the row takes no edge", async ({
  page,
}) => {
  await open(page, "empty");
  await trySamples(page);
  const row = ".sq-shell-rail-list [data-drop]:not([data-drop='trash']):not([data-drop='hidden'])";
  await expect(page.locator(row).first()).toBeVisible();
  await dragOver(page, row);
  await expect(page.locator("[data-drop-target]")).toHaveCount(0);
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveCount(0);
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "b.png", { type: "image/png" }));
    el?.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, row);
  await expect(front(page)).toContainText("Added 1 item to your library");
  await expect.poll(() => realCount(page)).toBe(1);
});

test("leaving while an undo in the samples runs leaves the person's undo working", async ({
  page,
}) => {
  await open(page, "with-saves");
  await palette(page, "Try the Sample Library");
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  await page.locator(".sq-grid-card").first().click();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(front(page).getByRole("button", { name: "Undo" })).toBeVisible();
  // The undo goes out as the samples end: their core never answers it.
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
    buttons.find((b) => b.textContent === "Undo" && b.closest(".sq-toast"))?.click();
    buttons.find((b) => b.textContent === "Leave")?.click();
  });
  await expect(note(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(12);
  await page.locator(".sq-grid-card").first().click();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect.poll(() => realCount(page)).toBe(11);
  await page.locator(".sq-grid-card").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => realCount(page)).toBe(12);
});

/** The host's calls the fake host recorded, by command. */
const calls = (page: Page, command: string) =>
  page.evaluate((c) => (window.__hostMock?.calls ?? []).filter(([k]) => k === c).length, command);
const focused = (page: Page) => page.locator("[role='dialog'].sq-morph");

test("opening the samples closes Quick Look through the Mac's host, once", async ({ page }) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
  await open(page, "with-saves");
  await page.locator(".sq-grid-card").first().click();
  await page.keyboard.press(" ");
  await expect.poll(() => calls(page, "quickLook")).toBe(1);
  await palette(page, "Try the Sample Library");
  await expect(note(page)).toBeVisible();
  await expect.poll(() => calls(page, "closeQuickLook")).toBe(1);
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  expect(await calls(page, "closeQuickLook")).toBe(1);
});

test("opening and leaving the samples close the focused view", async ({ page }) => {
  await open(page, "with-saves");
  await page.locator(".sq-grid-card").first().dblclick();
  await expect(focused(page)).toHaveCount(1);
  await palette(page, "Try the Sample Library");
  await expect(note(page)).toBeVisible();
  await expect(focused(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  await page.locator(".sq-grid-card").first().dblclick();
  await expect(focused(page)).toHaveCount(1);
  await palette(page, "Leave the Sample Library");
  await expect(note(page)).toHaveCount(0);
  await expect(focused(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(12);
});

test("Show in Squurl for a save of the person's while the samples show: they leave and it is focused", async ({
  page,
}) => {
  await open(page, "with-saves");
  const id = await page.evaluate(async () => {
    const r = await window.__firstLaunch?.client.call("items.query", { limit: 3 });
    return String(r?.rows[2]?.[0]);
  });
  await palette(page, "Try the Sample Library");
  await expect(note(page)).toBeVisible();
  await expect.poll(() => total(page)).toBeGreaterThan(100);
  await page.evaluate((x) => window.__firstLaunch?.showItem?.(x as never), id);
  await expect(note(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ctl = window.__squurlShell?.grid?.controller;
        if (!ctl) return [];
        const s = ctl.selection;
        return (s.all ? s.toArray(ctl.rows.rows.map((r) => r[0])) : s.toArray(s.set)).map(String);
      }),
    )
    .toEqual([id]);
  expect(await page.evaluate(() => window.__firstLaunch?.closed)).toBe(1);
});

/** The focused view as a person sees it: its layer shown and its counter in view. */
async function seenFocused(page: Page): Promise<void> {
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  await expect(page.locator(".sq-focus-count")).toBeVisible();
}

/** Double clicks a card, sees the focused view, and Escape brings the grid back. */
async function openAndClose(page: Page, nth = 0): Promise<void> {
  // A picture's card: a note (a words card) opens as a page, without the flight (lane KC2).
  const card = page.locator(".sq-grid-card:not([data-words])").nth(nth);
  await card.dblclick();
  await seenFocused(page);
  // Only the flight hides its card: a morph reading a grid since remounted opens without it.
  await expect(card).toHaveCSS("visibility", "hidden");
  await page.keyboard.press("Escape");
  await expect(focused(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-grid-area")).not.toHaveJSProperty("inert", true);
}

/** Opens the samples from the palette (a library with saves shows no start). */
async function paletteTry(page: Page): Promise<void> {
  await palette(page, "Try the Sample Library");
  await expect(note(page)).toBeVisible();
  await expect.poll(() => total(page)).toBeGreaterThan(100);
}

test("a sample opens in the focused view, after Leave and Try again, and in the person's library after", async ({
  page,
}) => {
  await open(page, "with-saves");
  await openAndClose(page);
  await paletteTry(page);
  await openAndClose(page, 3);
  await note(page).getByRole("button", { name: "Leave" }).click();
  await expect(note(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(12);
  await openAndClose(page, 1);
  await paletteTry(page);
  await openAndClose(page, 2);
});

test("on an empty library a sample opens in the focused view", async ({ page }) => {
  await open(page, "empty");
  await trySamples(page);
  await openAndClose(page);
});

/** The save's card, whole on the screen inside the grid. */
const inSight = (page: Page, id: string) =>
  expect
    .poll(() =>
      page.evaluate((x) => {
        const ctl = window.__squurlShell?.grid?.controller;
        const at = ctl?.rows.indexOf(x as never) ?? -1;
        const card = document.querySelector(`.sq-grid [data-idx='${at}']`)?.getBoundingClientRect();
        const box = document.querySelector(".sq-shell-grid")?.getBoundingClientRect();
        if (at < 0 || !card || !box) return "no card";
        return card.top >= box.top && card.bottom <= box.bottom ? "in sight" : "off screen";
      }, id),
    )
    .toBe("in sight");
/** The row of a query of the person's own library `back` places from its end. */
const fromTheEnd = (page: Page, scope: "library" | "unsorted", back: number) =>
  page.evaluate(
    async ([scope, back]) => {
      const r = await window.__firstLaunch?.client.call("items.query", { filter: { scope } });
      return String(r?.rows.at(-1 - back)?.[0]);
    },
    [scope, back] as const,
  );

for (const [where, back] of [
  ["the last", 0],
  ["one in the middle", 60],
] as const) {
  test(`Show in Squurl scrolls to ${where} of many saves, from another view`, async ({ page }) => {
    await open(page, "many-saves");
    const id = await fromTheEnd(page, "unsorted", back);
    await page.evaluate((x) => window.__firstLaunch?.showItem?.(x as never), id);
    await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await inSight(page, id);
    await expect(page.locator(".sq-grid-card[aria-selected='true']")).toHaveCount(1);
  });
}

test("Show on the added toast scrolls to the new save at the end of Oldest First", async ({
  page,
}) => {
  await open(page, "many-saves-oldest");
  const before = await realCount(page);
  await paletteTry(page);
  await pasteFile(page);
  await expect.poll(() => realCount(page)).toBe(before + 1);
  await front(page).getByRole("button", { name: "Show" }).click();
  await expect(note(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(before + 1);
  const id = await page.evaluate(async () => {
    const r = await window.__firstLaunch?.client.call("items.query", { sort: "newest", limit: 1 });
    return String(r?.rows[0]?.[0]);
  });
  await inSight(page, id);
});

test("a save opened from the palette, in a view it is not in, is where the grid is left", async ({
  page,
}) => {
  await open(page, "many-saves");
  const id = await fromTheEnd(page, "library", 0);
  await page.evaluate(
    (x) => window.__firstLaunch?.client.call("items.update", { id: x as never, title: "Zebra" }),
    id,
  );
  await page.getByRole("link", { name: /^Trash/ }).click();
  await expect.poll(() => total(page)).toBeLessThan(100);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Zebra");
  await page.getByRole("option", { name: /Zebra/ }).click();
  await seenFocused(page);
  await inSight(page, id);
  await page.keyboard.press("Escape");
  await expect(focused(page)).toHaveCount(0);
  await inSight(page, id);
});

const picture = (page: Page) => page.locator(".sq-morph-image");
const cardPictures = (page: Page) =>
  page.locator(".sq-grid-card > img").evaluateAll((els) => els.map((e) => e.getAttribute("src")));

/** The museum samples (lane SL2) at a card size, opened from the empty start. */
async function museum(page: Page, size = "medium"): Promise<void> {
  await page.goto(
    `/iframe.html?id=${story("samples-museum")}&viewMode=story&args=size:${size}&globals=scheme:light`,
  );
  await expect(note(page)).toBeVisible();
  await expect.poll(() => total(page)).toBe(177);
}

test("the museum samples: 177 works; one opens on its full file, after Leave and Try again too", async ({
  page,
}) => {
  await museum(page);
  await page.locator(".sq-grid-card").first().dblclick();
  await seenFocused(page);
  await expect(picture(page)).toHaveAttribute("src", /^\.\/samples\/full\/[a-z]+-\d+\.webp/);
  await page.keyboard.press("Escape");
  await expect(focused(page)).toHaveCount(0);
  await note(page).getByRole("button", { name: "Leave" }).click();
  // The person's library is empty again: the start returns.
  await expect(start(page)).toBeVisible();
  await trySamples(page);
  await expect.poll(() => total(page)).toBe(177);
  await openAndClose(page, 4);
  // The Inbox draws the grid lined (a remount): a sample still opens.
  await page.locator(".sq-rail-row", { hasText: "Inbox" }).first().click();
  await expect.poll(() => total(page)).toBe(32);
  await openAndClose(page, 1);
});

for (const [size, file] of [
  ["small", "grid"],
  ["medium", "grid"],
  ["large", "full"],
] as const) {
  test(`museum cards at ${size} show the ${file} file`, async ({ page }) => {
    await museum(page, size);
    await expect.poll(async () => (await cardPictures(page)).length).toBeGreaterThan(0);
    for (const src of await cardPictures(page)) {
      expect(src).toMatch(new RegExp(`^\\./samples/${file}/[a-z]+-\\d+\\.webp`));
    }
  });
}

test("a sample whose full file fails to load shows the card's picture and the counter", async ({
  page,
}) => {
  await page.route("**/samples/full/**", (route) => route.abort());
  await museum(page);
  await page.locator(".sq-grid-card").first().dblclick();
  await seenFocused(page);
  await expect(picture(page)).toHaveAttribute("src", /^\.\/samples\/grid\/[a-z]+-\d+\.webp/);
  await expect
    .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
});
