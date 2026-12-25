import { expect, type Page, test } from "@playwright/test";
import { chosenText } from "../helpers/chosen.ts";
import { openStory } from "../helpers/story.ts";

// The opened picture dragged into another app: past the window's edge it is handed to the host, as
// from the grid. The host is a stand-in that writes the call down. The pointer's events are the
// test's own, since a page under a system drag sees no buttons.

test.use({ viewport: { width: 1280, height: 800 } });

const stage = (page: Page) => page.locator(".sq-focus-stage");
const picture = (page: Page) => page.locator(".sq-morph-image");
const stack = (page: Page) => page.locator(".sq-drag-picture");
const carried = (page: Page) => page.locator(".sq-morph[data-carried]");
const calls = (page: Page) => page.evaluate(() => window.__dragOut?.calls ?? []);

async function open(page: Page, host = true): Promise<string> {
  if (host)
    await page.addInitScript(() => {
      const state: NonNullable<Window["__dragOut"]> = { calls: [] };
      window.__dragOut = state;
      window.__dragOutHost = (saves) => {
        state.calls.push(saves);
        return new Promise((resolve) => {
          state.answer = resolve;
        });
      };
    });
  await openStory(page, "app-rediscover--closed");
  await page.locator(".sq-grid-card[data-idx='1']").dblclick();
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  await still(page);
  return page.evaluate(() => String(window.__squurlShell?.grid?.controller.rows.idAt(1)));
}

/** The picture has come to rest. */
async function still(page: Page): Promise<void> {
  await expect(picture(page)).toBeVisible();
  await page.waitForFunction(() => {
    const w = window as unknown as { __at?: string; __same?: number };
    const r = document.querySelector(".sq-morph-image")?.getBoundingClientRect();
    const at = `${r?.x} ${r?.y} ${r?.height}`;
    w.__same = w.__at === at ? (w.__same ?? 0) + 1 : 0;
    w.__at = at;
    return w.__same > 20;
  });
}

async function fire(page: Page, type: string, x: number, y: number, metaKey = false) {
  await stage(page).evaluate(
    (el, e) =>
      el.dispatchEvent(
        new PointerEvent(e.type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: e.x,
          clientY: e.y,
          metaKey: e.metaKey,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
        }),
      ),
    { type, x, y, metaKey },
  );
}

/** The middle of the picture as it lies in the window. */
async function middle(page: Page): Promise<{ x: number; y: number }> {
  const b = await picture(page).boundingBox();
  if (!b) throw new Error("no picture");
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}

test("one that fits is taken along, and past the edge the host carries it, once", async ({
  page,
}) => {
  const id = await open(page);
  const { x, y } = await middle(page);
  await fire(page, "pointerdown", x, y);
  await fire(page, "pointermove", x + 3, y);
  expect(await stack(page).count()).toBe(0);
  await fire(page, "pointermove", x + 20, y + 10);
  await expect(stack(page)).toHaveCount(1);
  await expect(carried(page)).toHaveCount(1);
  await fire(page, "pointermove", -23, y);
  expect(await calls(page)).toHaveLength(0);
  await fire(page, "pointermove", -24, y);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(stack(page)).toHaveCount(0);
  await expect(carried(page)).toHaveCount(0);
  await fire(page, "pointermove", -60, y);
  await fire(page, "pointerup", -60, y);
  const [call] = (await calls(page)) as [
    { items: { id: string }[]; grab: { x: number; y: number } },
  ];
  expect(call.items).toMatchObject([{ id }]);
  expect(Math.abs(call.grab.x - 0.5)).toBeLessThan(0.02);
  expect(Math.abs(call.grab.y - 0.5)).toBeLessThan(0.02);
  // Nothing in the window took it, and the picture stands open as before.
  await page.evaluate(() => window.__dragOut?.answer?.("copy"));
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("let go in the window it goes back; Escape puts it back and closes nothing", async ({
  page,
}) => {
  await open(page);
  const { x, y } = await middle(page);
  await fire(page, "pointerdown", x, y);
  await fire(page, "pointermove", 300, 500);
  await expect(stack(page)).toHaveCount(1);
  await fire(page, "pointerup", 300, 500);
  await expect(stack(page)).toHaveCount(0);
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();

  await fire(page, "pointerdown", x, y);
  await fire(page, "pointermove", 300, 500);
  await expect(stack(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(stack(page)).toHaveCount(0);
  await expect(carried(page)).toHaveCount(0);
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  // The same press carries nothing any more.
  await fire(page, "pointermove", -40, 500);
  await fire(page, "pointerup", -40, 500);
  expect(await calls(page)).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("one larger than the window is moved by a drag, and with Command it is taken along", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "Zoom In" }).click({ clickCount: 4, delay: 20 });
  await expect
    .poll(async () => (await picture(page).boundingBox())?.height ?? 0)
    .toBeGreaterThan(900);
  await still(page);
  const before = await picture(page).boundingBox();
  await fire(page, "pointerdown", 500, 400);
  await fire(page, "pointermove", 500, 340);
  await fire(page, "pointerup", 500, 340);
  expect(await stack(page).count()).toBe(0);
  const after = await picture(page).boundingBox();
  expect(Math.round((before?.y ?? 0) - (after?.y ?? 0))).toBe(60);

  await fire(page, "pointerdown", 500, 400, true);
  await fire(page, "pointermove", 500, 340, true);
  await expect(stack(page)).toHaveCount(1);
  expect((await picture(page).boundingBox())?.y).toBe(after?.y);
  await fire(page, "pointermove", 500, -30, true);
  await expect.poll(() => calls(page)).toHaveLength(1);
});

test("where the host carries nothing a drag does nothing", async ({ page }) => {
  await open(page, false);
  const { x, y } = await middle(page);
  await fire(page, "pointerdown", x, y);
  await fire(page, "pointermove", x + 60, y + 60);
  await fire(page, "pointerup", x + 60, y + 60);
  expect(await stack(page).count()).toBe(0);
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
});

// From here on the mouse is the browser's own, which chooses text as it is dragged.

test("nothing is chosen as text on the way out, and the next click beside it closes", async ({
  page,
}) => {
  await open(page);
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 20, y + 10);
  await expect(carried(page)).toHaveCount(1);
  await page.mouse.move(-60, y, { steps: 12 });
  await expect.poll(() => calls(page)).toHaveLength(1);
  expect(await chosenText(page)).toBeNull();
  await expect(carried(page)).toHaveCount(0);
  await expect(picture(page)).toHaveCSS("opacity", "1");
  // Let go in the other app: the page hears of it beside itself (ShellWebView.endPress).
  await page.mouse.move(-10, -10);
  await page.mouse.up();
  await page.evaluate(() => window.__dragOut?.answer?.("copy"));
  expect(await chosenText(page)).toBeNull();
  const left = (await picture(page).boundingBox())?.x ?? 0;
  await page.mouse.click(left - 12, y);
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("a quick pull is out of the window at its first move, and goes along all the same", async ({
  page,
}) => {
  await open(page);
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(-60, y);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.mouse.up();
  await page.evaluate(() => window.__dragOut?.answer?.("copy"));
  // The button is up: the pointer coming back over the picture carries nothing.
  await page.mouse.move(x, y, { steps: 6 });
  await expect(carried(page)).toHaveCount(0);
  await expect(stack(page)).toHaveCount(0);
  expect(await calls(page)).toHaveLength(1);
});

test("what is taken along is let go when the pointer is taken from the page", async ({ page }) => {
  await open(page);
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 30, y);
  await expect(carried(page)).toHaveCount(1);
  // The pointer is taken from the page, as a system alert does.
  await stage(page).evaluate((el) => {
    for (let id = 0; id < 100; id++) if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  });
  await page.mouse.move(x - 32, y);
  await expect(carried(page)).toHaveCount(0);
  await expect(stack(page)).toHaveCount(0);
  await page.mouse.up();
});
