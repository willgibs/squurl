import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// A save whose file went missing (lane MF1). The stories' stand-in (src/shell/MissingFile.stories
// .tsx) answers `items.media` for originals with chosen saves in `missing`; the host is the fake
// one (src/shell/fakeHost.ts), which records each command and opens nothing.

test.describe.configure({ timeout: 180_000 });

const ONE = "The file for this item is missing.";
const PANEL = "The file for this item is missing. Add the same file again to put it back.";

const calls = (page: Page, name: string) =>
  page.evaluate(
    (n) => (window.__hostMock?.calls ?? []).filter(([c]) => c === n).map(([, v]) => v),
    name,
  );
const missingIds = (page: Page) =>
  page.evaluate(() => [...(window.__missingFiles?.ids ?? [])].map(String));
const idOf = (card: ReturnType<Page["locator"]>) =>
  card.evaluate((el) =>
    String(
      window.__squurlShell?.grid?.controller.rows.idAt(Number((el as HTMLElement).dataset.idx)),
    ),
  );
const toast = (page: Page, text: string) => page.locator(".sq-toast", { hasText: text });

test("a missing card is plain and says so in its words and its name; links and notes are never asked about", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const missing = page.locator(".sq-grid-card[data-missing]");
  await expect(missing).toHaveCount(3);
  // Plain (lane CD1): no picture and no mark; its words say the file is missing.
  await expect(missing.locator(".sq-grid-missing")).toHaveCount(0);
  await expect(missing.locator("img")).toHaveCount(0);
  for (const words of await missing.locator(".sq-grid-words").allTextContents()) {
    expect(words).toContain("File missing");
  }
  for (const name of await missing.evaluateAll((els) => els.map((e) => e.ariaLabel ?? ""))) {
    expect(name).toMatch(/, file missing$/);
  }
  // A card whose file is there is drawn as built.
  await expect(page.locator(".sq-grid-card:not([data-missing]) .sq-grid-missing")).toHaveCount(0);
  const asked = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const kinds = (window.__missingFiles?.asked ?? [])
      .flat()
      .map((id) => ctl?.records?.get(id)?.kind);
    return {
      kinds: [...new Set(kinds)],
      most: Math.max(...(window.__missingFiles?.asked ?? []).map((a) => a.length)),
    };
  });
  expect(
    asked.kinds.every((k) => k === "image" || k === "gif" || k === "video" || k === "file"),
  ).toBe(true);
  expect(asked.most).toBeLessThanOrEqual(50);
});

test("the focused view shows the panel, and Move to Trash moves the save with Undo", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const [id] = await missingIds(page);
  const panel = page.locator(".sq-focus-failed");
  await expect(panel.getByRole("status")).toHaveText(PANEL);
  await expect(page.locator(".sq-morph-image")).toHaveAttribute("data-missing", "");
  // Zoom is off: the capsule's controls are dimmed and Cmd+1 changes nothing.
  await expect(page.getByRole("button", { name: "Zoom In" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await panel.getByRole("button", { name: "Move to Trash" }).click();
  const moved = toast(page, "Moved 1 item to Trash");
  await expect(moved).toBeVisible();
  await expect(page.locator(".sq-morph")).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate((i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never), id),
    )
    .toBe(-1);
  await moved.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() =>
      page.evaluate((i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never), id),
    )
    .toBeGreaterThanOrEqual(0);
});

test("a missing video shows this panel, never the one for a video that cannot be played", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-video");
  await expect(page.locator(".sq-focus-failed").getByRole("status")).toHaveText(PANEL);
  await expect(page.getByText("This video cannot be played here.")).toHaveCount(0);
  await expect(page.locator(".sq-focus-media-layer video")).toHaveCount(0);
});

test("the Inspector's File row says the file is missing, and its Show in Finder says why", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--inspector-details");
  const row = page.locator(".sq-shell-details > div", { hasText: "File" });
  await expect(row.locator("dd")).toContainText(/ · missing/);
  await row.getByRole("button", { name: "Show in Finder" }).click();
  await expect(toast(page, ONE)).toBeVisible();
  expect(await calls(page, "reveal")).toEqual([]);
});

test("Cmd+C, Space and the card's menu on one missing save say why and do nothing else", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const card = page.locator(".sq-grid-card[data-missing]").first();
  await card.click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(toast(page, ONE)).toBeVisible();
  await page.keyboard.press("Space");
  // Guard: Cmd+C and Space reach no host call; only their absence can be checked.
  await page.waitForTimeout(100);
  expect(await calls(page, "copyPicture")).toEqual([]);
  expect(await calls(page, "quickLook")).toEqual([]);
  await card.click({ button: "right" });
  for (const name of ["Quick Look", "Copy", "Share…", "Show in Finder"]) {
    const item = page.getByRole("menuitem", { name, exact: true });
    await expect(item).toHaveAttribute("aria-disabled", "true");
    await expect(item).toHaveAttribute("title", ONE);
  }
  await expect(page.getByRole("menuitem", { name: /^Open in / })).toHaveAttribute("title", ONE);
  await expect(page.getByRole("menuitem", { name: "Move to Trash" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("three selected with one missing: Copy and Quick Look act on the two whose files are there", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const gone = page.locator(".sq-grid-card[data-missing]").first();
  const there = page.locator(".sq-grid-card:not([data-missing])");
  await gone.click();
  await there.nth(0).click({ modifiers: ["ControlOrMeta"] });
  await there.nth(1).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("option", { selected: true })).toHaveCount(3);
  const goneId = await idOf(gone);
  const two = [await idOf(there.nth(0)), await idOf(there.nth(1))].sort();
  await page.keyboard.press("ControlOrMeta+c");
  await expect
    .poll(async () => (await calls(page, "copyPicture"))[0]?.split(",").sort())
    .toEqual(two);
  await page.keyboard.press("Space");
  await expect
    .poll(async () => (await calls(page, "quickLook"))[0]?.split("@")[0]?.split(",").sort())
    .toEqual(two);
  expect((await calls(page, "copyPicture"))[0]).not.toContain(goneId);
});

test("put back by adding it again: media.ready asks again, the card is whole again and the toast says found", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const [id] = await missingIds(page);
  await page.evaluate((i) => {
    const m = window.__missingFiles;
    m?.ids.delete(i as never);
    m?.ready([i as never]);
  }, id);
  await expect(toast(page, "Found. The file for this item is back.")).toBeVisible();
  await expect(toast(page, "Found.").getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.locator(".sq-focus-failed")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).not.toHaveAttribute("data-missing", "");
  await expect(page.locator(".sq-grid-card[data-missing]")).toHaveCount(0);
});

/** Presses Tab until `target` has focus (at most `n` times). */
async function tabTo(
  page: Page,
  browserName: string,
  target: ReturnType<Page["locator"]>,
  n = 12,
): Promise<void> {
  const tab = tabKey(browserName);
  for (let i = 0; i < n; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(tab);
  }
  await expect(target).toBeFocused();
}

test("Move to Trash takes focus only by Tab, acts once on a held Return, and hands focus to the grid", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const button = page.locator(".sq-focus-failed").getByRole("button", { name: "Move to Trash" });
  await expect(button).toBeVisible();
  await expect(button).not.toBeFocused();
  await tabTo(page, browserName, button);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(toast(page, "Moved 1 item to Trash")).toHaveCount(1);
  // Guard: no second move may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(page.locator(".sq-toast", { hasText: "to Trash" })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-grid")))
    .toBe(true);
});

test("a double click on Move to Trash moves the save once", async ({ page }) => {
  await openStory(page, "app-missing-file--focused-picture");
  await page.locator(".sq-focus-failed").getByRole("button", { name: "Move to Trash" }).dblclick();
  await expect(toast(page, "Moved 1 item to Trash")).toHaveCount(1);
  // Guard: no second move may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(page.locator(".sq-toast", { hasText: "to Trash" })).toHaveCount(1);
});

test("when the file comes back with focus on Move to Trash, focus stays in the focused view", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-missing-file--focused-picture");
  const [id] = await missingIds(page);
  const button = page.locator(".sq-focus-failed").getByRole("button", { name: "Move to Trash" });
  await tabTo(page, browserName, button);
  await page.evaluate((i) => {
    window.__missingFiles?.ids.delete(i as never);
    window.__missingFiles?.ready([i as never]);
  }, id);
  await expect(page.locator(".sq-focus-failed")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-focus-controls")))
    .toBe(true);
});

test("a drag out of one missing save says why and hands nothing to the system", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __outCalls: unknown[] } & Window;
    w.__outCalls = [];
    w.__dragOutHost = (saves) => {
      w.__outCalls.push(saves);
      return new Promise(() => {});
    };
  });
  await openStory(page, "app-missing-file--three-missing");
  const card = page.locator(".sq-grid-card[data-missing]").first();
  const b = await card.boundingBox();
  if (!b) throw new Error("no card");
  const fire = (type: string, x: number, y: number) =>
    card.evaluate(
      (el, a) =>
        el.dispatchEvent(
          new PointerEvent(a.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: a.x,
            clientY: a.y,
            button: 0,
            buttons: 0,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
          }),
        ),
      { type, x, y },
    );
  const x = Math.round(b.x + b.width / 2);
  const y = Math.round(b.y + b.height / 2);
  await fire("pointerdown", x, y);
  await fire("pointermove", x + 12, y + 8);
  await expect(page.locator(".sq-drag-picture").last()).toBeVisible();
  await fire("pointermove", x, -40);
  await expect(toast(page, ONE)).toBeVisible();
  await fire("pointerup", x, -40);
  expect(
    await page.evaluate(() => (window as unknown as { __outCalls: unknown[] }).__outCalls),
  ).toEqual([]);
});

test("a host command that refuses a save asks about its file again, and the card says it is missing", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  const there = page.locator(".sq-grid-card:not([data-missing])").first();
  const id = await idOf(there);
  // The file went after it was asked about: the core now calls it missing, and the copy refuses.
  await page.evaluate((i) => {
    window.__missingFiles?.ids.add(i as never);
    if (window.__hostMock) window.__hostMock.refuse = "copyPicture";
  }, id);
  const before = await page.evaluate(() => window.__missingFiles?.asked.length ?? 0);
  await there.click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(toast(page, "Could not copy")).toBeVisible();
  const asked = () =>
    page.evaluate(() => window.__missingFiles?.asked.map((a) => a.map(String)) ?? []);
  await expect
    .poll(async () => (await asked()).slice(before).some((a) => a.length === 1 && a[0] === id))
    .toBe(true);
  // Asked about that save alone. Its card turns plain and the grid re-packs (lane CD1), so a save
  // that comes into view is asked about too, for the first time; none asked before is asked again.
  const all = await asked();
  const earlier = new Set(all.slice(0, before).flat());
  for (const other of all.slice(before).flat())
    if (other !== id) expect(earlier.has(other)).toBe(false);
  await expect(page.locator(".sq-grid-card[data-missing]")).toHaveCount(4);
});

/** A missing card's chip or caption, and the boxes of every glyph of its words (lane CD1). */
const plain = (page: Page) =>
  page
    .locator(".sq-grid-card[data-missing]:has(.sq-card-source)")
    .first()
    .evaluate((card) => {
      const box = (el: Element | null) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
      };
      const source = card.querySelector(".sq-card-source");
      const words: { left: number; right: number; top: number; bottom: number }[] = [];
      const layer = card.querySelector(".sq-grid-words");
      if (layer) {
        const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) words.push(r);
        }
        for (const svg of layer.querySelectorAll("svg")) {
          const b = box(svg);
          if (b) words.push(b);
        }
      }
      return {
        source: box(source),
        sourceOpacity: source ? Number(getComputedStyle(source).opacity) : 0,
        text: layer?.textContent ?? "",
        marks: card.querySelectorAll(".sq-grid-missing").length,
        words,
      };
    });
const meet = (
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test("a missing card's chip at rest lies under none of its words", async ({ page }) => {
  await openStory(page, "app-missing-file--missing-with-chip");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  const c = await plain(page);
  if (!c.source) throw new Error("no chip");
  expect(c.sourceOpacity).toBe(1);
  expect(c.marks).toBe(0);
  expect(c.text).toContain("File missing");
  expect(c.words.length).toBeGreaterThan(0);
  for (const w of c.words) expect(meet(w, c.source)).toBe(false);
});

test("a missing card's hover caption lies under none of its words", async ({ page }) => {
  await openStory(page, "app-missing-file--missing-with-caption");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await expect.poll(async () => (await plain(page)).sourceOpacity).toBe(1);
  const c = await plain(page);
  if (!c.source) throw new Error("no caption");
  expect(c.marks).toBe(0);
  expect(c.text).toContain("File missing");
  expect(c.words.length).toBeGreaterThan(0);
  for (const w of c.words) expect(meet(w, c.source)).toBe(false);
});

test("a card whose picture fails after its file was found there asks again and says it is missing", async ({
  page,
}) => {
  await openStory(page, "app-missing-file--three-missing");
  // A picture whose file was there when its card was first asked about (lane FC1).
  const idx = await page
    .locator(".sq-grid-card:not([data-missing]):has(img[data-loaded])")
    .first()
    .getAttribute("data-idx");
  const card = page.locator(`.sq-grid [data-idx='${idx}']`);
  const id = await idOf(card);
  const asks = () => page.evaluate(() => window.__missingFiles?.asked.flat().map(String) ?? []);
  const before = await asks();
  expect(before).toContain(id);
  // Its file goes; its picture is asked for again (a new address: new previews, which ask
  // nothing about the file themselves) and fails to load.
  await page.evaluate((i) => {
    const m = window.__missingFiles;
    m?.ids.add(i as never);
    m?.broken.add(i as never);
    m?.ready([i as never], ["thumbnail"]);
  }, id);
  await expect(card).toHaveAttribute("data-missing", "");
  await expect(card).toHaveAttribute("data-words", "");
  await expect(card.locator(".sq-grid-words")).toContainText("File missing");
  await expect(page.locator(".sq-grid-card[data-missing]")).toHaveCount(4);
  // Asked about that save again, without being opened, and about no other save asked before. A
  // save first seen now is asked about once: the card turned plain and the grid re-packed, so
  // another card may have come into view (lane CD1).
  const again = (await asks()).slice(before.length);
  expect(again).toContain(id);
  for (const other of again) if (other !== id) expect(before).not.toContain(other);
  await expect(page.locator(".sq-focus-stage")).toHaveCount(0);
});
