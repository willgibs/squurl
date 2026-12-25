import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Dragging saves out of the window (lane DO1): 24 px past an edge the page's drag is handed to the
// host, which the Mac app turns into a system drag. Here the host is a stand-in that records the
// call and answers when the test says. Every pointer event is dispatched by the test (never the
// real mouse outside the viewport), with no buttons, since a page under a system drag sees none.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const W = 1280;
const H = 800;
const PLAYGROUND = "app-dragging--playground";

declare global {
  interface Window {
    __dragOut?: {
      calls: unknown[];
      answer?: (op: "copy" | "none") => void;
      fail?: (why: Error) => void;
    };
    /** Lets a core that holds back its records answer. */
    __answerRecords?: () => void;
  }
}

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
const stack = (page: Page) => page.locator(".sq-drag-picture");
const held = (page: Page) => page.locator(".sq-shell-grid [data-held]");
const selectedCount = (page: Page) =>
  page.locator(".sq-shell-grid [role='option'][aria-selected='true']").count();
const outCalls = (page: Page) => page.evaluate(() => window.__dragOut?.calls.length ?? -1);
/** Commands that would change the library. */
const writes = (page: Page) =>
  page.evaluate(
    () =>
      window.__dragMock?.calls.filter(
        // A list is read, also that of the moves.
        (c) =>
          /add|trash|hide|update|remove|delete|undo|restore|move/i.test(c) && !c.endsWith(".list"),
      ) ?? ["no mock"],
  );

/** The library's activity, which is also what Undo walks back. */
const history = (page: Page) =>
  page.evaluate(async () =>
    JSON.stringify(await window.__dragMock?.client.call("history.list", { limit: 500 })),
  );

/** Installs the stand-in host before the story builds its host. */
async function withHost(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: NonNullable<Window["__dragOut"]> = { calls: [] };
    window.__dragOut = state;
    window.__dragOutHost = (saves) => {
      state.calls.push(saves);
      return new Promise((resolve, reject) => {
        state.answer = resolve;
        state.fail = reject;
      });
    };
  });
}

/** Dispatches a pointer event on a card (the grid follows the gesture from there). */
async function fire(page: Page, idx: number, type: string, x: number, y: number): Promise<void> {
  await card(page, idx).evaluate(
    (el, { type, x, y }) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: 0,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
        }),
      ),
    { type, x, y },
  );
}

/** Presses a card and carries it past the 4 px threshold, so the stack shows. */
async function lift(page: Page, idx: number): Promise<{ x: number; y: number }> {
  const b = await card(page, idx).boundingBox();
  if (!b) throw new Error("no card");
  const at = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  await fire(page, idx, "pointerdown", at.x, at.y);
  await fire(page, idx, "pointermove", at.x + 12, at.y + 8);
  await expect(stack(page).last()).toBeVisible();
  return at;
}

async function select(page: Page, idxs: number[]): Promise<void> {
  for (const [n, i] of idxs.entries()) {
    await card(page, i).click(n === 0 ? {} : { modifiers: ["ControlOrMeta"] });
  }
  await expect.poll(() => selectedCount(page)).toBe(idxs.length);
}

/** A file dragged over the window and dropped, as the system would send it. */
async function dropFile(page: Page, taken = false): Promise<void> {
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([1, 2, 3])], "back.png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover"]) {
      window.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
      );
    }
  });
  await expect(page.locator(".sq-shell-drop")).toHaveCount(taken ? 1 : 0);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([1, 2, 3])], "back.png", { type: "image/png" }));
    window.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }),
    );
  });
}

const SIDES: [string, (d: number) => [number, number]][] = [
  ["left", (d) => [-d, 400]],
  ["top", (d) => [640, -d]],
  ["right", (d) => [W + d, 400]],
  ["bottom", (d) => [640, H + d]],
];

test.describe("with a host that drags out", () => {
  test.beforeEach(async ({ page }) => {
    await withHost(page);
    await openStory(page, PLAYGROUND);
  });

  test("23 px past each edge the page's drag goes on; at 24 px it is handed off once", async ({
    page,
  }) => {
    await select(page, [0, 1, 2]);
    const activity = await history(page);
    for (const [n, [side, at]] of SIDES.entries()) {
      await lift(page, 0);
      await fire(page, 0, "pointermove", ...at(23));
      await expect(stack(page).last(), side).toBeVisible();
      expect(await outCalls(page), side).toBe(n);
      await fire(page, 0, "pointermove", ...at(24));
      await expect(stack(page), side).toHaveCount(0);
      await expect(held(page), side).toHaveCount(0);
      await expect.poll(() => outCalls(page), { message: side }).toBe(n + 1);
      // Moves after the hand-off belong to the system's drag, not the page's.
      await fire(page, 0, "pointermove", ...at(60));
      await fire(page, 0, "pointerup", ...at(60));
      expect(await outCalls(page), side).toBe(n + 1);
      await page.evaluate(() => window.__dragOut?.answer?.("copy"));
    }
    const ids = await page.evaluate(() => {
      const ctl = window.__squurlShell?.grid?.controller;
      return [0, 1, 2].map((i) => String(ctl?.rows.idAt(i)));
    });
    const first = (await page.evaluate(() => window.__dragOut?.calls[0])) as {
      items: { id: string }[];
      links: unknown[];
      notes: string[];
      pressed?: { kind: string; index: number };
    };
    expect(
      [...first.items, ...first.links.map(() => "link"), ...first.notes.map(() => "note")].length,
    ).toBe(3);
    for (const it of first.items) expect(ids).toContain(it.id);
    // The pressed card goes last: the system's picture keeps it on top.
    expect(first.items.at(-1)?.id).toBe(ids[0]);
    expect(first.pressed).toEqual({ kind: "items", index: first.items.length - 1 });
    // Nothing in the library changed: no activity, so no undo step; and the selection stays.
    expect(await writes(page)).toEqual([]);
    expect(await history(page)).toBe(activity);
    expect(await selectedCount(page)).toBe(3);
    await expect(page.locator(".sq-toast")).toHaveCount(0);
  });

  test("while its own drag is out the window takes no drop, until the host answers", async ({
    page,
  }) => {
    await lift(page, 1);
    await fire(page, 1, "pointermove", -30, 300);
    await expect.poll(() => outCalls(page)).toBe(1);
    await dropFile(page);
    await expect(page.locator(".sq-toast")).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
    await page.evaluate(() => window.__dragOut?.answer?.("copy"));
    // Answered: the window takes drops again.
    await dropFile(page, true);
    await expect.poll(async () => (await writes(page)).length).toBeGreaterThan(0);
  });

  test("a press in the page also clears it", async ({ page }) => {
    await lift(page, 1);
    await fire(page, 1, "pointermove", W + 40, 300);
    await expect.poll(() => outCalls(page)).toBe(1);
    await dropFile(page);
    expect(await writes(page)).toEqual([]);
    await fire(page, 3, "pointerdown", 640, 400);
    await fire(page, 3, "pointerup", 640, 400);
    await dropFile(page, true);
    await expect.poll(async () => (await writes(page)).length).toBeGreaterThan(0);
  });

  /** Everything selected and the grid at its top. */
  async function selectAll(page: Page): Promise<void> {
    const first = page.locator(".sq-shell-grid [role='option'][data-idx]").first();
    await expect(first).toBeVisible();
    await card(page, Number(await first.getAttribute("data-idx"))).click();
    await page.keyboard.press("Home");
    await expect(card(page, 0)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+a");
  }

  /**
   * One save with three hundred notes added over it: the grid has shown the save, which now lies far
   * below. Returns its id.
   */
  async function farDown(
    page: Page,
    save: { kind: "url"; url: string; title: string } | { kind: "note"; text: string },
  ): Promise<string> {
    const id = await page.evaluate(async (save) => {
      const client = window.__dragMock?.client;
      const r = await client?.call("items.add", { inputs: [save] });
      for (let b = 0; b < 2; b++) {
        const inputs = Array.from({ length: 150 }, (_, i) => ({
          kind: "note" as const,
          text: `far down ${b * 150 + i}`,
        }));
        await client?.call("items.add", { inputs });
      }
      const o = r?.outcomes[0];
      return o && "id" in o ? o.id : "";
    }, save);
    expect(id).not.toBe("");
    await expect
      .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? 0))
      .toBeGreaterThan(300);
    return id;
  }

  const recordHeld = (page: Page, id: string) =>
    page.evaluate((id) => !!window.__squurlShell?.grid?.controller.records?.get(id as never), id);

  test("a link whose record is not loaded yet goes as a link when everything is dragged out", async ({
    page,
  }) => {
    const url = "https://example.com/far-down";
    const linkId = await farDown(page, { kind: "url", url, title: "Far down" });
    // All is opened again, as at launch: the grid reads the records of the cards it shows, and the
    // link is not one of them.
    await page.getByRole("link", { name: /^Inbox/ }).click();
    await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.getByRole("link", { name: "All", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? 0))
      .toBeGreaterThan(300);
    await selectAll(page);
    await lift(page, 0);
    expect(await recordHeld(page, linkId)).toBe(false);
    await fire(page, 0, "pointermove", -30, 300);
    await expect.poll(() => outCalls(page)).toBe(1);
    const call = (await page.evaluate(() => window.__dragOut?.calls[0])) as {
      items: { id: string }[];
      links: { url: string; title?: string }[];
      notes: string[];
    };
    expect(call.links).toContainEqual({ url, title: "Far down" });
    expect(call.items.map((it) => it.id)).not.toContain(linkId);
    expect(call.items.length + call.links.length + call.notes.length).toBeGreaterThan(300);
    await page.evaluate(() => window.__dragOut?.answer?.("copy"));
    expect(await writes(page)).toEqual([]);
  });

  test("a link dragged out before the core has answered for its record waits, and goes as a link", async ({
    page,
  }) => {
    // The list asks once where the new save belongs. After that the core takes its time over records.
    await page.evaluate(() => {
      const real = window.__dragMock?.client;
      if (!real) return;
      const call = real.call.bind(real) as (c: string, ...a: unknown[]) => Promise<unknown>;
      const answered = new Promise<void>((resolve) => {
        window.__answerRecords = resolve;
      });
      let asked = 0;
      real.call = ((command: string, ...args: unknown[]) =>
        command === "items.get" && asked++ > 0
          ? answered.then(() => call(command, ...args))
          : call(command, ...args)) as typeof real.call;
    });
    const url = "https://example.com/just-saved";
    const id = await page.evaluate(async (url) => {
      const r = await window.__dragMock?.client.call("items.add", {
        inputs: [{ kind: "url", url, title: "Just saved" }],
      });
      const o = r?.outcomes[0];
      return o && "id" in o ? String(o.id) : "";
    }, url);
    const at = () =>
      page.evaluate(
        (id) => window.__squurlShell?.grid?.controller.rows.indexOf(id as never) ?? -1,
        id,
      );
    await expect.poll(at).toBeGreaterThanOrEqual(0);
    const idx = await at();
    await expect(card(page, idx)).toBeVisible();
    await lift(page, idx);
    await fire(page, idx, "pointermove", -30, 300);
    await expect(stack(page)).toHaveCount(0);
    expect(await recordHeld(page, id)).toBe(false);
    expect(await outCalls(page)).toBe(0);
    await page.evaluate(() => window.__answerRecords?.());
    await expect.poll(() => outCalls(page)).toBe(1);
    expect(await page.evaluate(() => window.__dragOut?.calls[0])).toMatchObject({
      items: [],
      links: [{ url, title: "Just saved" }],
      notes: [],
      pressed: { kind: "links", index: 0 },
    });
  });

  test("a note that another client changed while it was off screen goes out with its new words", async ({
    page,
  }) => {
    const noteId = await farDown(page, { kind: "note", text: "as it was" });
    await selectAll(page);
    const held = () =>
      page.evaluate((id) => {
        const records = window.__squurlShell?.grid?.controller.records;
        return [records?.get(id as never)?.note, records?.current(id as never)?.note];
      }, noteId);
    expect(await held()).toEqual(["as it was", "as it was"]);
    await page.evaluate(
      (id) =>
        window.__dragMock?.client.call("items.update", {
          id: id as never,
          note: "as it is now",
        }),
      noteId,
    );
    // The page has heard of it, and reads it again only when it shows.
    await expect.poll(held).toEqual(["as it was", undefined]);
    await lift(page, 0);
    await fire(page, 0, "pointermove", -30, 300);
    await expect.poll(() => outCalls(page)).toBe(1);
    const { notes } = (await page.evaluate(() => window.__dragOut?.calls[0])) as {
      notes: string[];
    };
    expect(notes).toContain("as it is now");
    expect(notes).not.toContain("as it was");
  });

  test("when the records cannot be read, nothing is carried as a link it is not, and nothing sticks", async ({
    page,
  }) => {
    await select(page, [0, 1]);
    const ids = await page.evaluate(() => {
      const ctl = window.__squurlShell?.grid?.controller;
      return [0, 1].map((i) => String(ctl?.rows.idAt(i)));
    });
    // Any record may be out of date, as after the page lost touch with the core, which now refuses to
    // read them: what they were says nothing about what goes out.
    await page.evaluate(() => {
      window.__squurlShell?.grid?.controller.records?.invalidate("all");
      const real = window.__dragMock?.client;
      if (!real) return;
      const call = real.call.bind(real);
      real.call = ((command: string, ...args: unknown[]) =>
        command === "items.get"
          ? Promise.reject(new Error("refused"))
          : (call as (c: string, ...a: unknown[]) => Promise<unknown>)(
              command,
              ...args,
            )) as typeof real.call;
    });
    await lift(page, 0);
    await fire(page, 0, "pointermove", -30, 300);
    await expect.poll(() => outCalls(page)).toBe(1);
    // Each goes by its id alone, as an original: the shell, which reads files, refuses what has none.
    const call = (await page.evaluate(() => window.__dragOut?.calls[0])) as {
      items: { id: string }[];
      links: unknown[];
      notes: unknown[];
    };
    expect(call.items).toEqual([{ id: ids[1] }, { id: ids[0] }]);
    expect(call.links).toEqual([]);
    expect(call.notes).toEqual([]);
    await expect(stack(page)).toHaveCount(0);
    await expect(held(page)).toHaveCount(0);
    // The drag could not begin: the window takes drops again, and the next drag works.
    await page.evaluate(() => window.__dragOut?.fail?.(new Error("badRequest")));
    // The read that failed is said, once (FX1, A).
    await expect(page.getByText("Could not drag: refused")).toHaveCount(1);
    await dropFile(page, true);
    await expect.poll(async () => (await writes(page)).length).toBeGreaterThan(0);
    await lift(page, 2);
    await expect(stack(page).last()).toBeVisible();
    await fire(page, 2, "pointerup", 640, 400);
    await expect(stack(page)).toHaveCount(0);
  });

  test("more than 500 saves are not handed off, and the toast says so once", async ({ page }) => {
    await page.evaluate(async () => {
      const client = window.__dragMock?.client;
      for (let b = 0; b < 3; b++) {
        const inputs = Array.from({ length: 150 }, (_, i) => ({
          kind: "note" as const,
          text: `drag out ${b * 150 + i}`,
        }));
        await client?.call("items.add", { inputs });
      }
    });
    await expect
      .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? 0))
      .toBeGreaterThan(500);
    // The grid now starts somewhere among the new notes: take the first card it shows.
    const first = page.locator(".sq-shell-grid [role='option'][data-idx]").first();
    await expect(first).toBeVisible();
    const idx = Number(await first.getAttribute("data-idx"));
    await card(page, idx).click();
    await page.keyboard.press("ControlOrMeta+a");
    const before = (await writes(page)).length;
    await lift(page, idx);
    await fire(page, idx, "pointermove", -30, 300);
    await fire(page, idx, "pointermove", -60, 320);
    await fire(page, idx, "pointermove", 640, H + 40);
    await expect(
      page.locator(".sq-toast", { hasText: "Drag out up to 500 items at a time." }),
    ).toHaveCount(1);
    // The page's drag goes on as in a browser.
    await expect(stack(page).last()).toBeVisible();
    await fire(page, idx, "pointerup", 640, H + 40);
    await expect(stack(page)).toHaveCount(0);
    expect(await outCalls(page)).toBe(0);
    expect((await writes(page)).length).toBe(before);
  });
});

test("with no host method the drag stops at the edge, as in a browser", async ({ page }) => {
  await openStory(page, PLAYGROUND);
  await lift(page, 1);
  await fire(page, 1, "pointermove", -40, 300);
  await expect(stack(page).last()).toBeVisible();
  await fire(page, 1, "pointerup", -40, 300);
  await expect(stack(page)).toHaveCount(0);
  expect(await writes(page)).toEqual([]);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});
