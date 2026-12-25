// Saves by hand and arrivals (round 17, R17-2), against the mock core: a pasted address, a
// dropped link, files dropped on a collection's row, its card and its open grid (filed, one Undo
// takes all back), the rows that never light, and a run of arrivals said by one toast. Drags and
// pastes are the page's own events with built DataTransfer objects: nothing reaches the system.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const STORY = "app-capture--playground";

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

/** The count the core keeps for a collection. */
const countOf = (page: Page, name: string) =>
  page.evaluate(async (n) => {
    const r = await window.__captureMock?.client.call("collections.list", {});
    return r?.collections.find((c) => c.name === n)?.itemCount ?? -1;
  }, name);

/** Keeps toasts from leaving on their own timer while a test reads them (shell.spec's rule). */
async function holdToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hold = () => {
      if (document.querySelector(".sq-toast")) window.dispatchEvent(new FocusEvent("blur"));
      requestAnimationFrame(hold);
    };
    requestAnimationFrame(hold);
  });
}

async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, text);
}

interface Carry {
  /** CSS selector of the element the drag rests over; `text` picks one by its text. */
  over: string;
  text?: string;
  /** PNG files by seed (each seed is new content), or addresses. */
  seeds?: number[];
  links?: string[];
  steps: ("dragenter" | "dragover" | "drop" | "dragleave")[];
  /** More types on the drag, as a browser lists them beside a link. */
  data?: Record<string, string>;
}

/** A drag from outside the window, as the page sees it. */
async function carry(page: Page, c: Carry): Promise<void> {
  await page.evaluate((o) => {
    const b64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    const dt = new DataTransfer();
    for (const s of o.seeds ?? []) {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      bytes[bytes.length - 20] = s;
      dt.items.add(new File([bytes], `drop-${s}.png`, { type: "image/png" }));
    }
    if (o.links) dt.setData("text/uri-list", o.links.join("\r\n"));
    for (const [type, value] of Object.entries(o.data ?? {})) dt.setData(type, value);
    const el = [...document.querySelectorAll(o.over)].find(
      (e) => o.text === undefined || e.textContent?.includes(o.text),
    );
    if (!el) throw new Error(`nothing at ${o.over}`);
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of o.steps) {
      el.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
      );
    }
  }, c);
}

const ROW = ".sq-shell-rail .sq-rail-row";
/** The toast in front: not replaced by a newer one, not leaving. */

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await holdToasts(page);
});

test("a pasted address is saved as a link, once; other text adds nothing", async ({ page }) => {
  const before = await total(page);
  await paste(page, "two words");
  await paste(page, "ftp://example.com/file");
  await paste(page, "  https://journal.example.org/notes/grids \n");
  await expect(page.getByText("Added a link")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
  await paste(page, "https://journal.example.org/notes/grids");
  await expect(page.getByText("This link is already in your library")).toBeVisible();
  expect(await total(page)).toBe(before + 1);
});

test("an address pasted into a text field, or while a panel is up, adds nothing", async ({
  page,
}) => {
  const before = await total(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "https://field.example.org/");
    document
      .querySelector("input[type='search']")
      ?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
  });
  // A panel stands in as the window's modal rule sees one (`data-sq-modal`).
  await page.evaluate(() => {
    const panel = document.createElement("div");
    panel.setAttribute("data-sq-modal", "");
    panel.id = "stand-in-panel";
    document.body.append(panel);
  });
  await paste(page, "https://panel.example.org/");
  await carry(page, {
    over: ".sq-shell-grid",
    links: ["https://panel.example.org/drop"],
    steps: ["dragenter", "dragover", "drop"],
  });
  await page.evaluate(() => document.getElementById("stand-in-panel")?.remove());
  await paste(page, "https://after.example.org/");
  await expect(page.getByText("Added a link")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
});

test("a dropped text/uri-list saves each address as a link in one go", async ({ page }) => {
  const before = await total(page);
  await carry(page, {
    over: ".sq-shell-grid",
    links: ["https://a.example.com/", "# a comment", "https://b.example.com/x"],
    steps: ["dragenter", "dragover", "drop"],
  });
  await expect(page.getByText("Added 2 links")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 2);
});

test("files on a collection's row are filed, duplicates too, and one Undo takes all back", async ({
  page,
}) => {
  await carry(page, {
    over: ".sq-shell-grid",
    seeds: [11],
    steps: ["dragenter", "dragover", "drop"],
  });
  await expect(page.getByText("Added 1 item")).toBeVisible();
  const all = await total(page);
  const before = await countOf(page, "Interiors");
  await carry(page, {
    over: ROW,
    text: "Interiors",
    seeds: [11, 12],
    steps: ["dragenter", "dragover"],
  });
  const row = page.locator(`${ROW}[data-drop-target]`);
  await expect(row).toHaveText("Interiors");
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add 2 items to Interiors");
  await expect(page.locator(".sq-shell-drop-label")).toHaveCount(0);
  await carry(page, { over: ROW, text: "Interiors", seeds: [11, 12], steps: ["drop"] });
  await expect(page.locator("[data-drop-target]")).toHaveCount(0);
  await expect(page.getByText("Added 2 items to Interiors")).toBeVisible();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before + 2);
  expect(await total(page)).toBe(all + 1);
  await page.locator(FRONT_TOAST).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before);
  await expect.poll(() => total(page)).toBe(all);
});

test("Hidden and Trash do not light; a drop there adds to the library", async ({ page }) => {
  for (const name of ["Hidden", "Trash", "Inbox"]) {
    await carry(page, { over: ROW, text: name, seeds: [21], steps: ["dragenter", "dragover"] });
    await expect(page.locator("[data-drop-target]")).toHaveCount(0);
    await expect(page.locator(".sq-shell-drop-label")).toHaveText("Drop to add to your library");
    await carry(page, { over: ROW, text: name, seeds: [21], steps: ["dragleave"] });
    await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
  }
  const before = await total(page);
  await carry(page, {
    over: ROW,
    text: "Trash",
    seeds: [22],
    steps: ["dragenter", "dragover", "drop"],
  });
  await expect(page.getByText("Added 1 item.", { exact: true })).toBeVisible();
  await expect.poll(() => total(page)).toBe(before + 1);
});

test("files on a collection's card on the Collections screen are filed", async ({ page }) => {
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  const card = ".sq-collection[data-drop]";
  await expect(page.locator(card).first()).toBeVisible();
  const before = await countOf(page, "Interiors");
  await carry(page, {
    over: card,
    text: "Interiors",
    seeds: [31, 32, 33],
    steps: ["dragenter", "dragover"],
  });
  await expect(page.locator(`${card}[data-drop-target]`)).toContainText("Interiors");
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add 3 items to Interiors");
  await carry(page, { over: card, text: "Interiors", seeds: [31, 32, 33], steps: ["drop"] });
  await expect(page.getByText("Added 3 items to Interiors")).toBeVisible();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before + 3);
});

test("an empty collection is one low row, opens while files are over the page, and holds what is dropped", async ({
  page,
}) => {
  // Posters' items leave it, so it is empty, with full shelves before and after it.
  await page.evaluate(async () => {
    const c = window.__captureMock?.client;
    const posters = (await c?.call("collections.list", {}))?.collections.find(
      (x) => x.name === "Posters",
    );
    if (!c || !posters) throw new Error("no Posters");
    const { rows } = await c.call("items.query", { filter: { collectionIds: [posters.id] } });
    const itemIds = rows.map((r) => r[0]);
    if (itemIds.length > 0) await c.call("collections.removeItems", { id: posters.id, itemIds });
  });
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  const shelf = page.locator(".sq-collection[data-drop]", { hasText: "Posters" });
  const place = shelf.locator(".sq-shelf-empty");
  const height = () => place.evaluate((el) => (el as HTMLElement).clientHeight);
  await expect(place).toHaveText("Drop pictures here");
  await expect(shelf.getByRole("link")).toHaveAccessibleName("Posters, 0 items");
  await expect.poll(height).toBe(36);
  // Over another collection: the page is where something may drop, so the place is open already.
  const over = { over: ".sq-collection[data-drop]", text: "Interiors", seeds: [71] };
  await carry(page, { ...over, steps: ["dragenter", "dragover"] });
  await expect.poll(height).toBeGreaterThanOrEqual(152);
  await carry(page, { ...over, steps: ["dragleave"] });
  await expect.poll(height).toBe(36);
  // Dropped on it, it stays open until the pictures stand there.
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".sq-shelf-empty");
    const row = el?.closest("li");
    if (!row) throw new Error("no row");
    document.body.dataset.fell = "no";
    let dropped = false;
    window.addEventListener("drop", () => {
      dropped = true;
    });
    const look = () => {
      const now = row.querySelector<HTMLElement>(".sq-shelf-empty, .sq-shelf");
      if (dropped && now && now.clientHeight < 100) document.body.dataset.fell = "yes";
      if (!row.querySelector(".sq-shelf-picture")) requestAnimationFrame(look);
    };
    look();
  });
  const on = { over: ".sq-collection[data-drop]", text: "Posters", seeds: [81, 82] };
  await carry(page, { ...on, steps: ["dragenter", "dragover"] });
  await expect.poll(height).toBeGreaterThanOrEqual(152);
  await carry(page, { ...on, steps: ["drop"] });
  await expect(shelf.locator(".sq-shelf-picture")).toHaveCount(2);
  await expect(page.locator("body")).toHaveAttribute("data-fell", "no");
});

test("the words by the pointer count files only: one link of three types has no number", async ({
  page,
}) => {
  const url = "https://journal.example.org/notes/grids";
  await carry(page, {
    over: ROW,
    text: "Interiors",
    data: {
      "text/uri-list": url,
      "text/plain": url,
      "text/html": `<a href="${url}">Grids</a>`,
    },
    steps: ["dragenter", "dragover"],
  });
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add to Interiors");
  await carry(page, { over: ROW, text: "Interiors", steps: ["dragleave"] });
  await carry(page, {
    over: ROW,
    text: "Interiors",
    seeds: [41],
    steps: ["dragenter", "dragover"],
  });
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add 1 item to Interiors");
});

test("files anywhere on an open collection's grid are filed into it", async ({ page }) => {
  await page.locator(ROW, { hasText: "Interiors" }).click();
  const before = await countOf(page, "Interiors");
  await carry(page, { over: ".sq-shell-grid", seeds: [41], steps: ["dragenter", "dragover"] });
  await expect(page.locator(".sq-shell-drop-label")).toHaveText("Drop to add to Interiors");
  await carry(page, { over: ".sq-shell-grid", seeds: [41], steps: ["drop"] });
  await expect(page.getByText("Added 1 item to Interiors")).toBeVisible();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before + 1);
  await page.locator(FRONT_TOAST).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before);
});

test("a run of arrivals is one toast that counts up; Show opens the Inbox with them selected", async ({
  page,
}) => {
  const ids = await page.evaluate(async () => {
    const mock = window.__captureMock;
    const r = await mock?.client.call("items.add", {
      inputs: [1, 2, 3].map((i) => ({ kind: "note" as const, text: `arrived ${i}` })),
    });
    return (r?.outcomes ?? []).flatMap((o) => (o.status === "added" ? [o.id] : []));
  });
  expect(ids).toHaveLength(3);
  const arrive = (itemIds: string[]) =>
    page.evaluate((its) => {
      window.__captureMock?.library.emit({
        event: "inbox.arrived",
        at: new Date().toISOString(),
        folderId: "wf_01JEZ0000000000000000000P4",
        name: "Squurl",
        kind: "phone",
        count: its.length,
        itemIds: its,
      } as never);
    }, itemIds);
  await arrive(ids.slice(0, 1));
  await expect(page.getByText("1 picture arrived from iPhone")).toBeVisible();
  await arrive(ids.slice(1));
  await expect(page.getByText("3 pictures arrived from iPhone")).toBeVisible();
  await expect(page.locator(".sq-toast:not([data-ending-style])")).toHaveCount(1);
  // Show acts once on a double click, and its toast then goes.
  await page.locator(FRONT_TOAST).getByRole("button", { name: "Show" }).dblclick();
  await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");
  await expect
    .poll(() => page.locator(".sq-shell-grid [role='option'][aria-selected='true']").count())
    .toBe(3);
  await expect(page.locator(".sq-toast:not([data-ending-style])")).toHaveCount(0);
});

test("a 200-character collection name is cut inside the smallest window, by the pointer and in the capsule", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 420 });
  const name = `Long${"n".repeat(196)}`;
  await page.evaluate(async (n) => {
    await window.__captureMock?.client.call("collections.create", { name: n });
  }, name);
  const row = page.locator(ROW, { hasText: "Longnnn" });
  // The sidebar has folded there, and comes with what is dragged in: a browser goes on saying where
  // the drag is, also while the hand rests.
  await expect(page.locator(".sq-shell-rail")).toHaveCount(0);
  await carry(page, { over: ".sq-shell-grid", seeds: [21], steps: ["dragenter"] });
  await expect
    .poll(async () => {
      await carry(page, { over: ".sq-shell-grid", seeds: [21], steps: ["dragover"] });
      return row.count();
    })
    .toBe(1);
  await expect(row).toBeVisible();
  const inside = (selector: string) =>
    page.evaluate((s) => {
      const el = document.querySelector<HTMLElement>(s);
      if (!el) return "missing";
      const r = el.getBoundingClientRect();
      // Cut: the name is shortened with an ellipsis (as the rail's labels are), or the words
      // run past the box and the box's own ellipsis cuts them.
      const range = document.createRange();
      range.selectNodeContents(el);
      const cut =
        (el.textContent ?? "").includes("…") ||
        range.getBoundingClientRect().width > el.clientWidth;
      return r.left >= 0 && r.right <= window.innerWidth && cut ? "inside, cut" : "outside";
    }, selector);
  await carry(page, { over: ROW, text: "Longnnn", seeds: [21], steps: ["dragover"] });
  await expect.poll(() => inside(".sq-shell-drop-pointer .sq-drag-label")).toBe("inside, cut");
  await carry(page, { over: ROW, text: "Longnnn", seeds: [21], steps: ["dragleave"] });
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Show Sidebar" }).click();
  await row.click();
  await carry(page, { over: ".sq-shell-grid", seeds: [22], steps: ["dragenter", "dragover"] });
  await expect(page.locator(".sq-shell-drop-label")).toContainText("Drop to add to Longnnn");
  await expect.poll(() => inside(".sq-shell-drop-label")).toBe("inside, cut");
});
