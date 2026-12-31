// Everything at once on the home page: the wall's own screen, the window grown until it is all there
// is, and a library of the visitor's own pictures (docs/design/site.md §5 and §6).
import { expect, type Page, test } from "@playwright/test";
import { demoFrame, stillHand } from "./live.ts";

const canvas = (page: Page) => page.locator("#wall canvas");
const order = (page: Page, name: string) => page.locator("#wall").getByRole("button", { name });
const look = (page: Page) =>
  page.locator("#wall .all").evaluate((el) => {
    document.documentElement.style.scrollBehavior = "auto";
    el.scrollIntoView({ block: "center" });
  });
const COUNT = 122;

test("the wall comes together once it is looked at, goes on to Likeness, and is then the visitor's", async ({
  page,
}) => {
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-order", "color");
  await expect(page.locator("#wall")).not.toHaveAttribute("data-whole", "");
  // Somebody goes down by about one screen, and has only the upper part of it in view.
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = "auto";
    document.querySelector("#wall")?.scrollIntoView();
  });
  await expect(canvas(page)).toHaveAttribute("data-pictures", String(COUNT));
  await expect(canvas(page)).toHaveAttribute("data-order", "likeness");
  await expect(order(page, "Likeness")).toHaveAttribute("aria-pressed", "true");
  // By this the app's own rules show which one it is.
  await expect(page.locator("#wall [data-pressed]")).toHaveText("Likeness");

  await order(page, "Time").click();
  await expect(canvas(page)).toHaveAttribute("data-order", "time");
  await expect(canvas(page)).not.toHaveAttribute("data-flies", "");
  // The samples are of about three months.
  expect(await page.locator("#wall .months span").count()).toBeGreaterThan(1);
  await order(page, "Color").focus();
  await page.keyboard.press("Enter");
  await expect(canvas(page)).toHaveAttribute("data-order", "color");
  await expect(page.locator("#wall .months span")).toHaveCount(0);
  // Pressed once, it stays as it was left.
  await page.waitForTimeout(4000);
  await expect(canvas(page)).toHaveAttribute("data-order", "color");
});

test.describe("with Reduce Motion", () => {
  test.use(stillHand);

  test("the wall stands there finished, and its switch turns it without a flight", async ({
    page,
  }) => {
    await page.goto("/");
    await look(page);
    await expect(canvas(page)).toHaveAttribute("data-pictures", String(COUNT));
    await order(page, "Likeness").click();
    await expect(canvas(page)).toHaveAttribute("data-order", "likeness");
    await expect(canvas(page)).not.toHaveAttribute("data-flies", "");
  });

  test("Try It Here fills the window, and Escape or a button puts it back where it was", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const win = page.locator("#live");
    const at = await win.boundingBox();
    const tryIt = page.getByRole("button", { name: "Try It Here" }).first();
    for (const back of [
      () => page.keyboard.press("Escape"),
      () => page.getByRole("button", { name: "Back to Page" }).click(),
      () => win.locator(".lights").click(),
    ]) {
      await tryIt.click();
      await expect
        .poll(() => win.boundingBox())
        .toEqual({ x: 0, y: 0, ...(page.viewportSize() as object) });
      // The keys are the app's, and nothing behind it can be reached.
      await page.keyboard.press("Meta+f");
      await expect(frame.getByRole("searchbox", { name: "Search" })).toBeFocused();
      // Out of the field first, and not out of the app at once.
      await page.keyboard.press("Escape");
      await expect(frame.getByRole("searchbox", { name: "Search" })).not.toBeFocused();
      await expect(win).toHaveAttribute("data-full", "");
      expect(await page.locator("#find").evaluate((el) => (el as HTMLElement).inert)).toBe(true);
      await back();
      await expect.poll(() => win.boundingBox()).toEqual(at);
      await expect(tryIt).toBeFocused();
      expect(await page.locator("#find").evaluate((el) => (el as HTMLElement).inert)).toBe(false);
    }
  });

  test("a visitor's own pictures stand as a wall in their colors, and are sent nowhere", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" || r.postData()) asked.push(`${r.method()} ${r.url()}`);
      else if (
        new URL(r.url()).protocol !== "blob:" &&
        !r.url().startsWith(new URL("/", page.url()).href)
      )
        asked.push(r.url());
    });
    // As a drop carries them, from anywhere on the page.
    await page.evaluate(async () => {
      const files = new DataTransfer();
      for (const [i, color] of [
        "#c22",
        "#e80",
        "#dc2",
        "#3a4",
        "#27c",
        "#63b",
        "#eee",
        "#222",
      ].entries()) {
        const canvas = Object.assign(document.createElement("canvas"), {
          width: 300,
          height: 200 + i * 40,
        });
        const at = canvas.getContext("2d") as CanvasRenderingContext2D;
        at.fillStyle = color;
        at.fillRect(0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
        files.items.add(new File([blob as Blob], `picture ${i}.png`, { type: "image/png" }));
      }
      files.items.add(new File(["words"], "notes.txt", { type: "text/plain" }));
      for (const type of ["dragenter", "dragover", "drop"])
        document.body.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: files }),
        );
    });
    const wall = frame.locator(".sq-wall canvas").first();
    await expect(frame.locator("[data-wall='everything']")).toBeVisible();
    await expect(wall).toHaveAttribute("data-pictures", "8");
    // Each in its own color: the core has them as they are.
    await frame.getByRole("button", { name: "See Everything" }).click();
    const cards = frame.locator(".sq-grid-card");
    await expect(cards).toHaveCount(8);
    await expect(frame.locator(".sq-shell-sample")).toHaveCount(0);
    expect(asked).toEqual([]);

    await page.getByRole("button", { name: "Back to Page" }).click();
    await expect(page.locator("#yours")).toContainText("8 pictures of yours, in this tab alone.");
    await page.locator("#yours").getByRole("button", { name: "Sample Library" }).click();
    await expect(frame.locator(".sq-shell-sample")).toBeVisible();
    await expect(page.locator("#yours")).toContainText("Or drop a folder of your own.");
  });
});

test("without WebGL there is a still, and no switch that would do nothing", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/");
  await look(page);
  const still = page.locator("#wall .wide");
  await expect(still).toBeVisible();
  await expect
    .poll(() => still.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await expect(page.locator("#wall .orders")).toBeHidden();
});

test("a phone gets a still of its own, and neither the pictures nor the app", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/");
  await look(page);
  const still = page.locator("#wall .tall");
  await expect
    .poll(() => still.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await expect(canvas(page)).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(asked.filter((p) => p.startsWith("/demo") || p === "/still/everything.webp")).toEqual([]);
  // Nothing runs out of the phone at its side.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await context.close();
});
