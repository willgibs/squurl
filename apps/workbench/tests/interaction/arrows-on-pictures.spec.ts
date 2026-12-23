import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// An arrow on what lies under it (packages/canvas/src/ink.ts): read from what is drawn, with real
// pointer and key events, on a board with a core in memory.
const STORY = "canvas-board--arrows-on-pictures";

interface Hooks {
  engine: { settled(): Promise<void> };
  core: { applyOps(ops: unknown[], by?: string): unknown };
}
const hooks = (page: Page) => page.evaluateHandle(() => window.__canvas as unknown as Hooks);
const node = (page: Page, id: string) => page.locator(`.sq-node[data-node-id="${id}"]`);
const elsewhere = async (page: Page, ops: unknown[]) =>
  (await hooks(page)).evaluate((c, o) => void c.core.applyOps(o, "Claude"), ops);
const settled = async (page: Page) => (await hooks(page)).evaluate((c) => c.engine.settled());

/** The inks from an arrow's beginning to its tip, as "dark, light", and whether there is a shade. */
const inksOf = (page: Page, id: string) =>
  node(page, id).evaluate((el) => {
    const inks: string[] = [];
    for (const path of el.querySelectorAll(".sq-node__line path")) {
      const [r = 0] =
        getComputedStyle(path)
          .stroke.match(/[\d.]+/g)
          ?.map(Number) ?? [];
      const ink = r > 128 ? "light" : "dark";
      if (inks.at(-1) !== ink) inks.push(ink);
    }
    return inks.join() + (el.querySelector(".sq-node__shade path") ? ", shaded" : "");
  });
const reads = (page: Page, id: string, inks: string) =>
  expect.poll(() => inksOf(page, id), { message: id }).toBe(inks);

for (const scheme of ["light", "dark"] as const) {
  test(`an arrow reads on what is under it, in ${scheme}`, async ({ page }) => {
    await openStory(page, STORY, scheme);
    const own = scheme === "light" ? "dark" : "light";
    await reads(page, "in-light", "dark");
    await reads(page, "in-dark", "light");
    await reads(page, "in-busy", "light, shaded");
    await reads(page, "light-dark", "dark,light");
    await reads(page, "on-colors", "light,dark");
    await reads(page, "from-board", own === "dark" ? "dark" : "light,dark");
    await reads(page, "across", own === "dark" ? "dark,light,dark" : "light,dark,light,dark,light");
    await reads(page, "bare", own);
    // Beside a picture it is as it always was.
    await reads(page, "to-edge", own);
  });
}

test("the ink changes at the edge of the thing, to the pixel", async ({ page }) => {
  await openStory(page, STORY, "light");
  await reads(page, "on-colors", "light,dark");
  const edge = await node(page, "blue").evaluate((el) => el.getBoundingClientRect().right);
  const ends = await node(page, "on-colors").evaluate((el) => {
    const path = el.querySelector<SVGPathElement>(".sq-node__line path") as SVGPathElement;
    const { x, y } = path.getPointAtLength(path.getTotalLength());
    const at = new DOMPoint(x, y).matrixTransform(path.getScreenCTM() as DOMMatrix);
    return at.x;
  });
  expect(Math.abs(ends - edge)).toBeLessThan(0.5);
});

test("it settles when the arrow is let go, and goes back with Undo", async ({ page }) => {
  await openStory(page, STORY, "light");
  await reads(page, "in-dark", "light");
  const b = await node(page, "in-dark").boundingBox();
  if (!b) throw new Error("no arrow");
  // On its line, a third of the way along.
  const from = await node(page, "in-dark").evaluate((el) => {
    const path = el.querySelector<SVGPathElement>(".sq-node__line path") as SVGPathElement;
    const { x, y } = path.getPointAtLength(path.getTotalLength() / 3);
    const at = new DOMPoint(x, y).matrixTransform(path.getScreenCTM() as DOMMatrix);
    return { x: at.x, y: at.y };
  });
  await page.keyboard.down("Meta");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 420, from.y, { steps: 6 });
  expect(await inksOf(page, "in-dark")).toBe("light");
  await page.mouse.up();
  await page.keyboard.up("Meta");
  await settled(page);
  await reads(page, "in-dark", "dark");
  await page.keyboard.press("Meta+z");
  await reads(page, "in-dark", "light");
});

test("it follows what is under it: another color, moved away, gone", async ({ page }) => {
  await openStory(page, STORY, "light");
  await reads(page, "on-colors", "light,dark");
  await elsewhere(page, [{ op: "set", id: "blue", set: { color: { color: "#f4ecd8" } } }]);
  await reads(page, "on-colors", "dark");
  await elsewhere(page, [{ op: "set", id: "dark", set: { y: -1200 } }]);
  await reads(page, "in-dark", "dark");
  await elsewhere(page, [{ op: "set", id: "dark", set: { y: 0 } }]);
  await reads(page, "in-dark", "light");
  await elsewhere(page, [{ op: "remove", id: "dark" }]);
  await reads(page, "in-dark", "dark");
});

test("where a picture cannot be read, its recorded color decides", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/samples/**", (r) => r.abort());
  await openStory(page, STORY, "light");
  await reads(page, "in-dark", "light");
  await reads(page, "in-light", "dark");
  expect(errors).toEqual([]);
});

test("seen from far it is drawn in the same inks", async ({ page }) => {
  await openStory(page, STORY, "light");
  await reads(page, "on-colors", "light,dark");
  const at = async (id: string) => {
    const b = await node(page, id).boundingBox();
    if (!b) throw new Error(`no ${id}`);
    return b;
  };
  const line = await at("on-colors");
  // Enough things in view that the board draws them all itself.
  await elsewhere(
    page,
    Array.from({ length: 130 }, (_, i) => ({
      op: "add",
      node: {
        id: `speck-${i}`,
        x: (i % 65) * 18,
        y: 640 + Math.floor(i / 65) * 18,
        w: 12,
        h: 12,
        z: 100 + i,
        color: { color: "#888888" },
      },
    })),
  );
  await expect(page.locator(".sq-board[data-far]")).toBeAttached();
  await expect(page.locator(".sq-node--arrow")).toHaveCount(0);
  // The lightest and the darkest place of the drawing, down one column on each color.
  const down = (x: number) =>
    page.locator(".sq-board__far").evaluate(
      (el, [x, y, h]) => {
        const c = el as HTMLCanvasElement;
        const k = c.width / c.clientWidth;
        const { left, top } = c.getBoundingClientRect();
        const { data } = (c.getContext("2d") as CanvasRenderingContext2D).getImageData(
          Math.round((x - left) * k),
          Math.round((y - top) * k),
          1,
          Math.round(h * k),
        );
        let [least, most] = [255, 0];
        for (let i = 0; i < data.length; i += 4) {
          const light = Math.min(data[i] as number, data[i + 1] as number, data[i + 2] as number);
          least = Math.min(least, Math.max(data[i] as number, data[i + 1] as number));
          most = Math.max(most, light);
        }
        return { least, most };
      },
      [x, line.y - 10, line.height + 60] as const,
    );
  await expect.poll(async () => (await down(line.x + 40)).most).toBeGreaterThan(220);
  await expect.poll(async () => (await down(line.x + line.width - 30)).least).toBeLessThan(50);
});
