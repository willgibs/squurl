// The first launch: the empty library's start, how it gives way to the first saves or the samples and
// comes back, the drop over it, and the sample library opened and left at run time, against a stand-in host whose
// person's library is one mock core and whose `sampleLibrary` makes a fresh second one. Drags and
// pastes are the page's own events with built DataTransfer objects: nothing reaches the system.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { atRest, openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const story = (name: string) => `app-first-launch--${name}`;
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const start = (page: Page) => page.locator(".sq-shell-start");
const note = (page: Page) => page.getByRole("note", { name: "Sample library" });
const ways = (page: Page) => start(page).getByRole("button");
const shell = (page: Page) => page.locator(".sq-shell");
const pictures = (page: Page) => page.locator(".sq-shell-start-picture");
const sidebar = (page: Page) => page.locator(".sq-shell-rail");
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

test("the empty library starts with its ways in; two open Settings on Browser and Agents", async ({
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

test("a drop on a board of the samples goes to the person's library, and the board stays as it was", async ({
  page,
}) => {
  await open(page, "empty");
  await trySamples(page);
  await page.keyboard.press("Meta+3");
  await page.getByRole("button", { name: "New Board" }).first().click();
  const board = page.locator(".sq-board-page:not([data-leaving])");
  await expect(board.getByRole("textbox", { name: /name/i })).toBeFocused();
  await page.keyboard.press("Enter");
  await dragOver(page, ".sq-board-page");
  await expect(page.locator(".sq-shell-drop-label")).toHaveText("Drop to add to your library");
  await expect(board.locator("[data-lifted]")).toHaveCount(0);
  await pasteFile(page);
  await expect(front(page)).toContainText("Added 1 item to your library");
  await expect.poll(() => realCount(page)).toBe(1);
  await expect(board.locator(".sq-node")).toHaveCount(0);
  await front(page).getByRole("button", { name: "Show" }).click();
  await expect(note(page)).toHaveCount(0);
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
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
  await open(page, "with-saves");
  const kept = () =>
    page.evaluate(() =>
      Object.entries(window.__storyPreferencesKept?.initial ?? {})
        .filter(([k]) => k.startsWith("search.recent"))
        .map(([, v]) => v)
        .join(" "),
    );
  await paletteTry(page);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("poster");
  await search.press("Enter");
  // Guard: a search in the samples is not kept; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await kept()).not.toContain("poster");
  await note(page).getByRole("button", { name: "Leave" }).click();
  await expect.poll(() => total(page)).toBe(12);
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

test("at the smallest window the start is whole, and the samples' note leaves the list three rows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await open(page, "empty");
  const parts = [".sq-shell-start-mark", ".sq-shell-start-title", ".sq-shell-start-text"];
  for (const part of parts) await expect(start(page).locator(part)).toBeInViewport({ ratio: 1 });
  await expect(ways(page)).toHaveCount(3);
  for (const way of await ways(page).all()) await expect(way).toBeInViewport({ ratio: 1 });
  // The pictures begin under the words.
  const foot = await ways(page)
    .first()
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const top = await pictures(page)
    .first()
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThan(foot + 16);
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
  // The sidebar is seen for a moment more as it leaves, and must not take the focus with it.
  await expect(sidebar(page)).toBeHidden();
  await expect(start(page)).toBeFocused();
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

/** The ids of the saves that are selected in the grid. */
const selected = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return [];
    const s = ctl.selection;
    return (s.all ? s.toArray(ctl.rows.rows.map((r) => r[0])) : s.toArray(s.set)).map(String);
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
  await expect.poll(() => selected(page)).toEqual([id]);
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

for (const from of ["All", "Inbox"] as const) {
  test(`Show in Squurl right after a save shows it, from ${from} on a busy Mac`, async ({
    page,
  }) => {
    await open(page, "many-saves");
    const inbox = page.getByRole("link", { name: /^Inbox/ });
    if (from === "Inbox") {
      await inbox.click();
      await expect(inbox).toHaveAttribute("aria-current", "page");
      await expect.poll(() => total(page)).toBeGreaterThan(0);
    }
    const id = await page.evaluate(async (from) => {
      const hooks = window.__firstLaunch;
      if (!hooks) throw new Error("no story");
      const { client } = hooks;
      const { call } = client;
      let late = 1;
      // All takes the save in before the Inbox is there; or the Inbox itself has it late.
      client.call = async (command, ...rest) => {
        const { filter, ids } = { ...rest[0] } as { filter?: { scope?: string }; ids?: unknown };
        const isLate = from === "All" ? filter?.scope === "unsorted" : command !== "items.add";
        if (isLate && (from === "All" || (ids ?? filter)) && late-- > 0)
          await new Promise((r) => setTimeout(r, 300));
        return call.call(client, command, ...rest) as never;
      };
      const inputs = [{ kind: "note" as const, text: "Right after", title: "Right after" }];
      const { outcomes } = await client.call("items.add", { inputs });
      const { id } = outcomes[0] as { id: string };
      hooks.showItem?.(id as never);
      return id;
    }, from);
    await expect(inbox).toHaveAttribute("aria-current", "page");
    await inSight(page, id);
    await expect.poll(() => selected(page)).toEqual([id]);
  });
}

test("Show in Squurl shows a save though a change from before it reaches the view first", async ({
  page,
}) => {
  await open(page, "many-saves");
  const inbox = page.getByRole("link", { name: /^Inbox/ });
  await inbox.click();
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect.poll(() => total(page)).toBeGreaterThan(0);
  const before = await total(page);
  const id = await page.evaluate(async () => {
    const hooks = window.__firstLaunch;
    const gone = window.__squurlShell?.grid?.controller?.rows.idAt(0);
    if (!hooks || !gone) throw new Error("no story");
    const { client } = hooks;
    const { call } = client;
    // What became of the one that went is told late, and only then is the save read that came after it.
    let asked = () => {};
    const isAsked = new Promise<void>((r) => {
      asked = r;
    });
    client.call = async (command, ...rest) => {
      const { ids } = { ...rest[0] } as { ids?: readonly unknown[] };
      if (command === "items.get" && ids?.includes(gone)) {
        asked();
        await new Promise((r) => setTimeout(r, 200));
      }
      return call.call(client, command, ...rest) as never;
    };
    await client.call("items.trash", { ids: [gone] } as never);
    await isAsked;
    const inputs = [{ kind: "note" as const, text: "Right after", title: "Right after" }];
    const { outcomes } = await client.call("items.add", { inputs });
    const { id } = outcomes[0] as { id: string };
    hooks.showItem?.(id as never);
    return id;
  });
  await expect.poll(() => selected(page)).toEqual([id]);
  await inSight(page, id);
  expect(await total(page)).toBe(before);
});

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

/** The museum samples at a card size, opened from the empty start. */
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

// --------------------------------------------------------------- the start and what follows it

/** What the page looked like in the frame the start gave way, and where each card came from. */
interface Arrival {
  /** The start's pictures in the frame before, left to right. */
  band: { x: number; y: number; w: number; h: number }[];
  /** Each card made: where it is laid out, the first place of its flight, and its picture. */
  cards: {
    to: { x: number; y: number; w: number; h: number };
    from: { x: number; y: number; w: number; h: number } | null;
    /** It is in the window, or comes from there. The start waits for no other's picture. */
    inWindow: boolean;
    loaded: boolean;
  }[];
}

/** Watches for the start to go, from before what makes it go. */
async function watchArrival(page: Page): Promise<() => Promise<Arrival>> {
  await page.evaluate(() => {
    const box = (el: Element) => {
      const { x, y, width: w, height: h } = el.getBoundingClientRect();
      return { x, y, w, h };
    };
    const root = document.querySelector(".sq-shell") as HTMLElement;
    const w = window as unknown as { __arrival?: Promise<unknown> };
    w.__arrival = new Promise((done) => {
      let band: ReturnType<typeof box>[] = [];
      const look = () => {
        if (!root.hasAttribute("data-start-gone")) {
          band = [...document.querySelectorAll(".sq-shell-start-picture")].map(box);
          requestAnimationFrame(look);
          return;
        }
        const ctl = window.__squurlShell?.grid?.controller;
        const cards = (ctl?.visible ?? []).flatMap((i) => {
          const el = ctl?.elementAt(i);
          const area = ctl?.box;
          if (!ctl || !el || !area) return [];
          const r = i * 4;
          const [x, y, w, h] = ctl.layout.rects.slice(r, r + 4) as unknown as number[];
          const to = {
            x: area.left + ctl.domX(x as number),
            y: area.top + ctl.domY(y as number),
            w: w as number,
            h: h as number,
          };
          const flight = el
            .getAnimations()
            .map((a) => (a.effect as KeyframeEffect).getKeyframes())
            .find((k) => typeof k[0]?.transform === "string");
          const m = flight ? new DOMMatrix(String(flight[0]?.transform)) : null;
          const from = m && {
            x: area.left + m.e,
            y: area.top + m.f,
            w: to.w * m.a,
            h: to.h * m.d,
          };
          const img = el.querySelector("img");
          const inWindow = Math.min(to.y, from?.y ?? to.y) < innerHeight;
          return [{ to, from, inWindow, loaded: !img || (img.complete && img.naturalWidth > 0) }];
        });
        done({ band, cards });
      };
      requestAnimationFrame(look);
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __arrival: Promise<Arrival> }).__arrival);
}

/** A save from another client, as the extension or an agent makes it. */
const saveElsewhere = (page: Page, height = 90, fileName = "poster.png") =>
  page.evaluate(
    async ([height, fileName]) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 60, height });
      canvas.getContext("2d")?.fillRect(0, 0, 60, height);
      const base64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
      await window.__firstLaunch?.client.call("items.add", {
        inputs: [{ kind: "data", base64, mime: "image/png", fileName }],
      });
    },
    [height, fileName] as const,
  );

test("an empty library shows the start alone, with Add in reach of the keyboard", async ({
  page,
}) => {
  await open(page, "empty");
  await expect(sidebar(page)).toBeHidden();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  const toolbar = page.getByRole("toolbar", { name: "Library actions" });
  await expect(toolbar.getByRole("button")).toHaveText(["Add"]);
  // The pictures are for the eye: the button says what they are.
  await expect(start(page).getByRole("img")).toHaveCount(0);
  await expect(page.locator(".sq-shell-start-band")).toHaveAttribute("aria-hidden", "true");
  await ways(page).last().focus();
  await page.keyboard.press("Tab");
  await expect(toolbar.getByRole("button", { name: "Add" })).toBeFocused();
});

test("the samples' core starts after the first frame, and never for a library with saves", async ({
  page,
}) => {
  await open(page, "empty");
  await expect(pictures(page).first()).toBeVisible();
  expect(
    await page.evaluate(() => [
      window.__firstLaunch?.madeAtFirstFrame,
      window.__firstLaunch?.samples.length,
    ]),
  ).toEqual([0, 1]);
  await open(page, "with-saves");
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  expect(
    await page.evaluate(() => [
      window.__firstLaunch?.madeAtFirstFrame,
      window.__firstLaunch?.samples.length,
    ]),
  ).toEqual([0, 0]);
});

test("the window does not wait to hear where the app runs from; its note comes when it is known", async ({
  page,
}) => {
  await openStory(page, story("empty-late-place"));
  // The host has heard of the first screen, which shows the window, and it is the start.
  await expect
    .poll(() => page.evaluate(() => window.__firstLaunch?.madeAtFirstFrame ?? null))
    .not.toBeNull();
  await expect(ways(page).first()).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  await page.evaluate(() => window.__firstLaunch?.sayPlace?.());
  await expect(sidebar(page).locator(".sq-shell-place")).toBeVisible();
  await expect(ways(page).first()).toBeVisible();
});

/** Holds the start's pictures partway up, so every frame shows them in the same place. */
const holdTheRise = (page: Page) =>
  page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...how) {
      const a = animate.apply(this, how);
      if (this.matches(".sq-shell-start-picture")) {
        a.pause();
        a.currentTime = 200;
      }
      return a;
    };
  });

for (const rising of [false, true]) {
  const where = rising ? "were on their way up" : "stood";
  test(`Try lifts the pictures into the grid from where they ${where}, in the same columns`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    if (rising) await holdTheRise(page);
    await open(page, "empty-museum");
    // At rest or held: what is compared is one place, not two frames of a movement.
    const foot = page.locator(".sq-shell-start-band");
    await atRest(foot);
    expect(await foot.evaluate((el) => el.getAnimations({ subtree: true }).length > 0)).toBe(
      rising,
    );
    const add = page.getByRole("button", { name: "Add", exact: true });
    const addAt = await add.boundingBox();
    const arrival = await watchArrival(page);
    await page.getByRole("button", { name: "Try the Sample Library" }).click();
    const { band, cards } = await arrival();
    expect(band.length).toBeGreaterThanOrEqual(4);
    const shown = cards.filter((c) => c.inWindow);
    expect(shown.length).toBeGreaterThanOrEqual(band.length);
    expect(shown.filter((c) => !c.loaded)).toEqual([]);
    // Every picture that stood there is a card that starts in its very place.
    for (const p of band) {
      const card = cards.find(
        ({ from }) => from && Math.abs(from.x - p.x) < 1.5 && Math.abs(from.y - p.y) < 1.5,
      );
      expect(card, `${p.x}, ${p.y}`).toBeTruthy();
      expect(Math.abs((card?.from?.w ?? 0) - p.w)).toBeLessThan(1.5);
      expect(Math.abs((card?.from?.h ?? 0) - p.h)).toBeLessThan(1.5);
    }
    // The columns keep their order: what stood further left lands further left.
    const xs = (of: "from" | "to") => [...new Set(cards.map((c) => Math.round(c[of]?.x ?? -1)))];
    const byStart = [...cards].sort((a, b) => (a.from?.x ?? 0) - (b.from?.x ?? 0));
    const landed = byStart.map((c) => c.to.x);
    expect(landed).toEqual([...landed].sort((a, b) => a - b));
    expect(xs("from")).toHaveLength(xs("to").length);
    await expect(sidebar(page)).toBeVisible();
    await expect(start(page)).toHaveCount(0);
    expect(await add.boundingBox()).toEqual(addAt);
  });
}

test("a first save from elsewhere: the picture lands in its place, and nothing else moves", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "empty");
  const add = page.getByRole("button", { name: "Add", exact: true });
  const addAt = await add.boundingBox();
  const arrival = await watchArrival(page);
  await saveElsewhere(page);
  const { cards } = await arrival();
  expect(cards).toHaveLength(1);
  const [card] = cards;
  expect(card?.loaded).toBe(true);
  // It is shown in the middle first, larger, then takes the grid's first place.
  const middle = (card?.from?.x ?? 0) + (card?.from?.w ?? 0) / 2;
  expect(Math.abs(middle - 640)).toBeLessThan(2);
  await expect(start(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeVisible();
  await expect
    .poll(async () => (await page.locator(".sq-grid-card").boundingBox())?.x)
    .toBeCloseTo(card?.to.x ?? -1, 0);
  // Laid out once, where it stays.
  expect(card?.to.x).toBe(220);
  expect(card?.to.y).toBe(64);
  expect(await add.boundingBox()).toEqual(addAt);
  // The core made ready for the samples went with the start.
  expect(await page.evaluate(() => window.__firstLaunch?.closed)).toBe(1);
});

/** The card in view: whether it is still on its way, and how far it is drawn from its place. */
const onItsWay = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const card = ctl?.elementAt(0);
    const at = card?.getBoundingClientRect();
    if (!ctl || !card || !at) return null;
    const [x = 0, y = 0] = ctl.layout.rects;
    return {
      arriving: document.querySelector(".sq-shell")?.hasAttribute("data-start-gone"),
      moving: card.getAnimations().some((a) => a instanceof Animation && a.playState === "running"),
      off: Math.round(
        Math.hypot(at.x - ctl.box.left - ctl.domX(x), at.y - ctl.box.top - ctl.domY(y)),
      ),
      start: document.querySelectorAll(".sq-shell-start").length,
    };
  });
const IN_PLACE = { arriving: false, moving: false, off: 0, start: 0 };

for (const [what, act] of [
  ["a key", (page: Page) => page.keyboard.press("Shift")],
  ["a press", (page: Page) => page.mouse.down()],
  ["a second save", (page: Page) => saveElsewhere(page, 60)],
] as const) {
  test(`${what} as the first save lands puts everything in its place at once`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, "empty");
    await page.mouse.move(1100, 700);
    await saveElsewhere(page);
    await page.waitForFunction(() =>
      document.querySelector(".sq-shell")?.hasAttribute("data-start-gone"),
    );
    // Large and still, where the words were.
    expect((await onItsWay(page))?.off).toBeGreaterThan(200);
    await act(page);
    if (what === "a second save") await expect.poll(() => total(page)).toBe(2);
    else expect(await onItsWay(page)).toEqual(IN_PLACE);
    await expect(start(page)).toHaveCount(0, { timeout: 300 });
    await expect(sidebar(page)).toBeVisible();
  });
}

test("nothing can scroll the window out of its place as the first save lands", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "empty");
  await saveElsewhere(page);
  await page.waitForFunction(() =>
    document.querySelector(".sq-shell")?.hasAttribute("data-start-gone"),
  );
  const moved = await page.evaluate(() => {
    const shell = document.querySelector(".sq-shell") as HTMLElement;
    const room = shell.scrollHeight - shell.clientHeight;
    shell.scrollTop = 200;
    return { room: room > 0, by: shell.scrollTop };
  });
  expect(moved).toEqual({ room: true, by: 0 });
});

test("a dropped picture comes from the pointer; Undo brings the start back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "empty");
  const arrival = await watchArrival(page);
  await page.evaluate(() => {
    const el = document.elementFromPoint(900, 300);
    const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 90 });
    const base64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "poster.png", { type: "image/png" }));
    const at = { clientX: 900, clientY: 300 };
    for (const type of ["dragenter", "dragover", "drop"])
      el?.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
      );
  });
  const [card] = (await arrival()).cards;
  const { x = 0, y = 0, w = 0, h = 0 } = card?.from ?? {};
  expect(Math.abs(x + w / 2 - 900)).toBeLessThan(2);
  expect(Math.abs(y + h / 2 - 300)).toBeLessThan(2);
  // Large, so that it is recognized before it travels.
  expect(w).toBeGreaterThan(card?.to.w ?? 0);
  await expect(sidebar(page)).toBeVisible();
  await front(page).getByRole("button", { name: "Undo" }).click();
  await expect(start(page)).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  await expect(pictures(page).first()).toBeVisible();
});

test("the samples opened by Return come in as by the pointer, and the grid stays at its top", async ({
  page,
}) => {
  await open(page, "empty");
  await page.getByRole("button", { name: "Try the Sample Library" }).focus();
  await page.keyboard.press("Enter");
  // The first card has the focus while it is still on its way.
  await page.waitForFunction(
    () => document.activeElement?.matches(".sq-grid[data-entering] .sq-grid-card") === true,
  );
  await expect(page.locator(".sq-grid[data-entering]")).toHaveCount(0);
  expect(await page.locator(".sq-grid").evaluate((el) => el.scrollTop)).toBe(0);
});

// Narrow, and where the toolbar only just holds what it holds once its buttons have opened.
for (const width of [720, 760, 920]) {
  test(`what the toolbar has no room for does not come and go as the samples open: ${width} px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 820 });
    await open(page, "empty");
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { __folds: seen });
      const look = () => {
        requestAnimationFrame(look);
        // The start's own toolbar has only Add, and hides what it will hold.
        if (!document.querySelector(".sq-shell[data-start-gone]") && seen.length === 0) return;
        const has = (part: string) => document.querySelector(part) !== null;
        const now = `search ${!has(".sq-shell-search-folded")}, everything ${has(".sq-shell-everything")}`;
        if (seen.at(-1) !== now) seen.push(now);
      };
      look();
    });
    await page.getByRole("button", { name: "Try the Sample Library" }).click();
    await expect(sidebar(page)).toBeVisible();
    await expect(start(page)).toHaveCount(0);
    await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-start-gone");
    await expect(page.getByRole("button", { name: "View", exact: true })).toBeVisible();
    const folds = await page.evaluate(() => (window as unknown as { __folds: string[] }).__folds);
    expect(folds).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test("a first save does not wait for its thumbnail, nor stop when it comes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "empty-late-thumbs");
  const src = () => page.locator(".sq-grid-card > img").getAttribute("src");
  const arrival = await watchArrival(page);
  await saveElsewhere(page, 90, "cma-129201.png");
  const [card] = (await arrival()).cards;
  expect(card?.loaded).toBe(true);
  expect(await src()).toMatch(/^\.\/samples\/full\/cma-129201\.webp/);
  // The thumbnail is made while the picture still stands large: it stays there.
  await page.evaluate(() => window.__firstLaunch?.makeThumbs?.());
  await expect.poll(src).toMatch(/^\.\/samples\/grid\/cma-129201\.webp\?v=/);
  await expect(page.locator(".sq-grid[data-entering]")).toHaveCount(1);
  await expect(page.locator(".sq-grid[data-entering]")).toHaveCount(0);
  await expect(page.locator(".sq-grid-card > img[data-loaded]")).toHaveCount(1);
});

test("a wheel as the first save lands ends that, and the grid scrolls again", async ({ page }) => {
  await open(page, "empty");
  await page.mouse.move(700, 500);
  await saveElsewhere(page);
  await expect(page.locator(".sq-grid[data-entering]")).toHaveCount(1);
  await page.mouse.wheel(0, 40);
  await expect(page.locator(".sq-grid[data-entering]")).toHaveCount(0, { timeout: 300 });
  await expect(start(page)).toHaveCount(0, { timeout: 300 });
  await expect(page.locator(".sq-grid")).toHaveCSS("overflow-y", "auto");
});

test("a first save while Settings is open arrives behind it, and closing leaves the focus in the window", async ({
  page,
}) => {
  await open(page, "empty");
  // By the keyboard, so the button has the focus that Settings gives back.
  await ways(page).filter({ hasText: "Save from Your Browser" }).focus();
  await page.keyboard.press("Enter");
  await expect(settings(page)).toBeVisible();
  await saveElsewhere(page);
  await expect(start(page)).toHaveCount(0);
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeHidden();
  await expect.poll(() => focusInWindow(page)).toBe(true);
});

test("a last save moved to the Trash keeps the sidebar, which now holds it", async ({ page }) => {
  await open(page, "empty");
  await saveElsewhere(page);
  await page.locator(".sq-grid-card").click();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(start(page)).toBeVisible();
  // It never left: not for the moment the Trash's count was still on its way either.
  await expect(shell(page)).toHaveAttribute("data-start", "beside");
  await expect(sidebar(page)).toBeVisible();
  await page.getByRole("link", { name: /^Trash/ }).click();
  await expect(start(page)).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(1);
  // The next save is not the first of all: it comes without the ceremony.
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(start(page)).toBeVisible();
  await expect(start(page)).not.toHaveAttribute("data-first");
});

test("a collection and no saves: the start stands beside the sidebar", async ({ page }) => {
  await open(page, "empty-with-collection");
  await expect(start(page)).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: "Posters" })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeVisible();
  const [left, right] = await page.evaluate(() => [
    document.querySelector(".sq-shell-rail")?.getBoundingClientRect().right ?? 0,
    Math.min(
      ...[...document.querySelectorAll(".sq-shell-start-picture")].map(
        (el) => el.getBoundingClientRect().left,
      ),
    ),
  ]);
  expect(right).toBeGreaterThanOrEqual(left as number);
});

test("the window's keys on the start: the places are reached and left, the rest wait", async ({
  page,
}) => {
  await open(page, "empty");
  // Nothing to hide and nothing to search: neither key does anything, nor says it can.
  await page.keyboard.press("Control+Meta+s");
  await page.keyboard.press("ControlOrMeta+f");
  await expect(sidebar(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByRole("combobox", {
    name: "Search items, collections, tags and commands",
  });
  await field.fill("sidebar");
  await expect(page.getByRole("option", { name: "Hide Sidebar" })).toHaveCount(0);
  await field.fill("inbox");
  await page.getByRole("option", { name: "Go to Inbox" }).click();
  await expect(start(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(start(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+2");
  await expect(start(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+1");
  await expect(start(page)).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  // The sidebar was never hidden by hand.
  await saveElsewhere(page);
  await expect(sidebar(page)).toBeVisible();
});

test("with Reduce Motion nothing travels: the start fades and the pictures are in their places", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "empty");
  await expect(pictures(page).first()).toBeVisible();
  const arrival = await watchArrival(page);
  await page.getByRole("button", { name: "Try the Sample Library" }).click();
  const { cards } = await arrival();
  expect(cards.length).toBeGreaterThan(4);
  expect(cards.every((c) => c.from === null)).toBe(true);
  await expect(sidebar(page)).toBeVisible();
});
